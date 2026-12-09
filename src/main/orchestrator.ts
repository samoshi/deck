import type { Agent } from "../shared/agents.js";
import { checkoutFor, fixPrompt, runningFixes, startFix, type FixProblem } from "./autofix.js";
import { prDetail } from "./github.js";
import { lastMessages } from "./indexer.js";
import { canShareBoard, canSharePullRequests, canShareSession, sharedSessions, WITHHELD } from "./sharing.js";
import { createIssue, getBoardCache, searchIssues } from "./board/board.js";
import { boardProvider } from "./board/provider.js";
import { attentionReasons, getPrInbox, prsAwaitingReview, refreshPrInbox, type InboxPr } from "./prInbox.js";
import { listRepos } from "./providers.js";
import { announcePing, createTerm, fileTermInGroup, killTerm, sendToTerm, userTypedWithin } from "./pty.js";
import { isManager, recordParent } from "./activity.js";
import { managerGroup } from "./managers.js";
import { getSettings } from "./settings.js";
import { listSessions, pingSession, unpingTerm, type AgentSession } from "./sessions.js";

// The tools the agent page's assistant gets, served over MCP (streamable
// HTTP, JSON responses) from deck's own server. This is what turns "ask deck"
// into an orchestrator: it can start agents, talk to them and act on PRs.

export type Json = Record<string, unknown>;

export interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  /** caller: the deck tab whose agent called, when it reached deck through
   *  its own MCP address (a manager does; see managers.ts). */
  run: (args: Json, context: { caller?: string }) => Promise<unknown>;
}

export const str = (description: string) => ({ type: "string", description });
export const schema = (properties: Json, required: string[] = []) => ({ type: "object", properties, required });

function requirePr(args: Json): InboxPr {
  const repo = String(args.repo ?? "");
  const number = Number(args.number);
  const inbox = getPrInbox();
  const pr = [...(inbox?.mine ?? []), ...(inbox?.reviewRequested ?? []), ...(inbox?.reviewed ?? [])].find((p) => p.repo === repo && p.number === number);
  if (!pr) throw new Error(`PR ${repo}#${number} is not in the inbox; call pr_inbox first`);
  return pr;
}

function describeInbox() {
  const inbox = getPrInbox();
  if (!inbox) return { error: "No PR data yet: gh may be unauthenticated or the first refresh is still running" };
  const fixes = runningFixes();
  return {
    viewer: inbox.viewer,
    at: new Date(inbox.at).toISOString(),
    mine: inbox.mine.map((pr) => ({
      ...pr,
      needsAttention: attentionReasons(pr),
      checkout: checkoutFor(pr.repo) ?? null,
      fixInProgress: fixes.filter((f) => f.repo === pr.repo && f.number === pr.number).map((f) => ({ problem: f.problem, term_id: f.termId })),
    })),
    reviewRequested: prsAwaitingReview(inbox),
    alreadyReviewed: inbox.reviewed ?? [],
  };
}

/** The live session running in a deck terminal, by session or terminal id. */
function liveSession(args: Json): AgentSession | undefined {
  const sessions = listSessions().filter((s) => s.term_id && s.status !== "ended");
  if (args.session_id) return sessions.find((s) => s.session_id === args.session_id);
  if (args.term_id) return sessions.find((s) => s.term_id === args.term_id);
  return undefined;
}

const TYPING_GUARD_MS = 10_000;
const BUSY: ReadonlySet<string> = new Set(["working", "needs_input"]);

// A relaunch of the same job while the first tab is still starting is the
// usual source of duplicate tabs, so start_agent hands back the first one.
const recentStarts = new Map<string, { termId: string; at: number }>();
const DEDUPE_MS = 10 * 60_000;
const startKey = (cwd: string, prompt: string) => `${cwd}\0${prompt.trim()}`;

/** Waits for the agent in a new tab to report through its hooks. A tab that
 *  never reports is usually stuck on a trust, login or update prompt. */
async function waitForStart(termId: string, seconds: number): Promise<AgentSession | undefined> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const session = listSessions().find((s) => s.term_id === termId && s.status !== "ended" && !s.session_id.startsWith("pending:"));
    if (session || Date.now() >= deadline) return session;
    await new Promise((r) => setTimeout(r, 500));
  }
}

const tools: Tool[] = [
  {
    name: "list_sessions",
    description: "Live agent sessions deck tracks (Claude Code and Codex), with status, project, ticket, terminal, the name given with /rename, and ping_reason when pinged. Statuses: working, needs_input, needs_review, idle.",
    inputSchema: schema({}),
    run: async () => sharedSessions(),
  },
  {
    name: "read_session",
    description: "The last messages of an agent session's transcript, to learn what it did or what it is asking.",
    inputSchema: schema({ session_id: str("Session id from list_sessions"), limit: { type: "integer", description: "Messages to return, default 20" } }, ["session_id"]),
    run: async (args) => {
      const sessionId = String(args.session_id);
      if (!canShareSession(sessionId)) throw new Error(`That session is not shared with you. ${WITHHELD}`);
      return lastMessages(sessionId, Number(args.limit) || 20);
    },
  },
  {
    name: "send_to_session",
    description: "Type a message into a running agent session's terminal and submit it: answer its question, approve its plan, or give it a follow-up task. For a Claude session that has a name, prefer your own SendMessage tool to that name: it reaches the agent between tool calls without typing over the user. This tool refuses while the agent is mid-turn or the user typed in that tab in the last 10 seconds, unless force is set. A one-line slash command (e.g. /compact) is typed so that it runs; use close_session rather than /exit.",
    inputSchema: schema({
      session_id: str("Session id from list_sessions"),
      text: str("What to send"),
      force: { type: "boolean", description: "Send even while the agent is working or the user is typing" },
    }, ["session_id", "text"]),
    run: async (args) => {
      const session = liveSession({ session_id: args.session_id });
      if (!session?.term_id) throw new Error("That session is not running in a deck terminal");
      if (!args.force) {
        if (BUSY.has(session.status)) throw new Error(`Not sent: the session is ${session.status}. ${session.name ? `Use SendMessage to "${session.name}", or retry` : "Retry"} when list_sessions shows it idle.`);
        if (userTypedWithin(session.term_id, TYPING_GUARD_MS)) throw new Error("Not sent: the user typed in that tab in the last 10 seconds. Retry shortly.");
      }
      sendToTerm(session.term_id, String(args.text));
      return { ok: true, term_id: session.term_id };
    },
  },
  {
    name: "start_agent",
    description: "Start a new Claude Code or Codex agent in a deck terminal with an opening prompt. Use for delegating work: fixing a ticket, investigating a repo, drafting a plan. Returns the terminal id; the session appears in list_sessions once it reports in.",
    inputSchema: schema({
      cwd: str("Absolute directory to run in; or give repo"),
      repo: str("Repository name (directory under the repo roots, or owner/name) when cwd is unknown"),
      prompt: str("The opening instruction for the agent"),
      agent: { type: "string", enum: ["claude", "codex"], description: "Defaults to the user's default agent" },
      issue_key: str("Board issue key to link the session to"),
      group: str("Tab group to file the new tab under, by name; made if missing"),
      name: str("Session name (Claude only), so you can reach the agent with SendMessage; also the tab title"),
      wait_seconds: { type: "integer", description: "How long to wait for the agent to report in, default 30; 0 returns at once" },
    }, ["prompt"]),
    run: async (args, { caller }) => {
      const cwd = args.cwd ? String(args.cwd) : args.repo ? checkoutFor(String(args.repo)) : caller ? listSessions().find((s) => s.term_id === caller)?.cwd : undefined;
      if (!cwd) throw new Error(`No local checkout found for ${String(args.repo ?? "(no repo given)")}; see list_repos`);
      const agent = (args.agent as Agent | undefined) ?? getSettings().defaultAgent;
      const prompt = String(args.prompt);
      const key = startKey(cwd, prompt);
      const earlier = recentStarts.get(key);
      if (earlier && Date.now() - earlier.at < DEDUPE_MS) {
        const running = listSessions().find((s) => s.term_id === earlier.termId && s.status !== "ended");
        if (running) return { term_id: earlier.termId, cwd, agent, deduped: true, status: running.session_id.startsWith("pending:") ? "starting" : running.status, note: "The same job is already open in this tab; not starting a second one. If it is stuck, ping the user rather than relaunching." };
      }
      const meta = await createTerm({ cwd, agent, prompt, name: args.name ? String(args.name) : undefined, closeOnExit: true, issueKey: args.issue_key ? String(args.issue_key) : undefined });
      recentStarts.set(key, { termId: meta.id, at: Date.now() });
      // A manager's workers hang under it in the Claude view, and land in its
      // group unless it names another.
      if (caller) recordParent(meta.id, caller);
      const groupName = args.group ? String(args.group) : caller && isManager(caller) ? managerGroup(caller) : undefined;
      const group = groupName ? (await fileTermInGroup(meta.id, groupName)).group : undefined;
      const wait = args.wait_seconds === undefined ? 30 : Math.max(0, Math.min(120, Number(args.wait_seconds) || 0));
      const session = wait ? await waitForStart(meta.id, wait) : undefined;
      return {
        term_id: meta.id, cwd, agent, group, name: args.name ?? undefined,
        started: wait ? Boolean(session) : undefined,
        session_id: session?.session_id,
        ...(wait && !session ? { note: `The agent has not reported in after ${wait}s; it may be stuck on a trust, login or update prompt. Ping the user with ping_session instead of starting it again.` } : {}),
      };
    },
  },
  {
    name: "ping_session",
    description: "Make a deck tab stand out because it needs the user: it moves to a Needs you section at the top of the sidebar, glows, shows the reason, and a desktop notification goes out. Clears when the user focuses or types into the tab, or with unping_session. Give session_id or term_id.",
    inputSchema: schema({
      session_id: str("Session id from list_sessions"),
      term_id: str("Terminal id, when the session id is unknown"),
      reason: str("What the user needs to do, in a few words; shown on the tab and in the notification"),
    }, ["reason"]),
    run: async (args) => {
      if (!args.session_id && !args.term_id) throw new Error("Give session_id or term_id");
      const reason = String(args.reason).trim();
      if (!reason) throw new Error("Give a reason");
      const session = pingSession({ sessionId: args.session_id ? String(args.session_id) : undefined, termId: args.term_id ? String(args.term_id) : undefined }, reason);
      announcePing(session.term_id!, session.name || session.title || "A session", reason);
      return { session_id: session.session_id, term_id: session.term_id, pinged: true };
    },
  },
  {
    name: "unping_session",
    description: "Clear a ping set with ping_session. Give session_id or term_id.",
    inputSchema: schema({ session_id: str("Session id from list_sessions"), term_id: str("Terminal id") }),
    run: async (args) => {
      const termId = args.term_id ? String(args.term_id) : listSessions().find((s) => s.session_id === args.session_id)?.term_id;
      if (!termId) throw new Error(args.session_id ? "That session is not running in a deck terminal" : "Give session_id or term_id");
      return { term_id: termId, cleared: unpingTerm(termId) };
    },
  },
  {
    name: "close_session",
    description: "Close a deck tab and end the agent in it. Use when a worker is finished, superseded or a duplicate; never type /exit, which leaves a shell behind. Refuses while the agent is working or waiting on the user unless force is set. Give session_id or term_id.",
    inputSchema: schema({
      session_id: str("Session id from list_sessions"),
      term_id: str("Terminal id, as start_agent returns"),
      force: { type: "boolean", description: "Close even while the agent is working or waiting on the user" },
    }),
    run: async (args) => {
      if (!args.session_id && !args.term_id) throw new Error("Give session_id or term_id");
      const session = liveSession(args);
      const termId = session?.term_id ?? (args.term_id ? String(args.term_id) : undefined);
      if (!termId) throw new Error("That session is not running in a deck terminal");
      if (session && BUSY.has(session.status) && !args.force) throw new Error(`Not closed: the session is ${session.status}. Read it first, or pass force.`);
      killTerm(termId);
      return { term_id: termId, closed: true };
    },
  },
  {
    name: "set_group",
    description: "File an existing deck tab under a named tab group in the sidebar (made if missing), or take it out of its group with an empty name. Give term_id or session_id.",
    inputSchema: schema({
      term_id: str("Terminal id, as start_agent returns"),
      session_id: str("Session id from list_sessions, when the terminal id is unknown"),
      group: str("Group name; empty string ungroups"),
    }, ["group"]),
    run: async (args) => {
      const termId = args.term_id ? String(args.term_id) : listSessions().find((s) => s.session_id === args.session_id)?.term_id;
      if (!termId) throw new Error(args.session_id ? "That session is not running in a deck terminal" : "Give term_id or session_id");
      return fileTermInGroup(termId, String(args.group ?? ""));
    },
  },
  {
    name: "list_repos",
    description: "Local repository checkouts deck knows about (name and path).",
    inputSchema: schema({}),
    run: async () => listRepos(),
  },
  {
    name: "pr_inbox",
    description: "The user's open pull requests (with review decision, CI state, mergeability, what needs attention and whether a fix agent is already on it) and PRs waiting on their review.",
    inputSchema: schema({ refresh: { type: "boolean", description: "Fetch fresh data from GitHub first" } }),
    run: async (args) => {
      if (!canSharePullRequests()) return { error: WITHHELD };
      if (args.refresh) await refreshPrInbox();
      return describeInbox();
    },
  },
  {
    name: "pr_detail",
    description: "Details of one pull request: checks, reviewers, commits, changed files.",
    inputSchema: schema({ repo: str("owner/name"), number: { type: "integer" } }, ["repo", "number"]),
    run: async (args) => {
      if (!canSharePullRequests()) throw new Error(WITHHELD);
      const detail = await prDetail(String(args.repo), Number(args.number));
      if (!detail) throw new Error("PR not found");
      const { files, commits, ...rest } = detail;
      return { ...rest, commits: commits.slice(-10), files: files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })) };
    },
  },
  {
    name: "fix_pr",
    description: "Start an agent on one of the user's PRs to fix failing CI, resolve merge conflicts, or address requested changes. Returns the existing fix if one is already running.",
    inputSchema: schema({
      repo: str("owner/name"),
      number: { type: "integer" },
      problem: { type: "string", enum: ["ci_failed", "conflicts", "changes_requested"] },
      agent: { type: "string", enum: ["claude", "codex"] },
    }, ["repo", "number", "problem"]),
    run: async (args) => {
      const pr = requirePr(args);
      const problem = args.problem as FixProblem;
      const fix = await startFix(pr, problem, args.agent as Agent | undefined);
      return { ...fix, prompt: fixPrompt(pr, problem) };
    },
  },
  {
    name: "search_issues",
    description: "Search the issue tracker beyond the board mirror: backlog, epics, other projects. The query is in the tracker's own language: JQL for Jira, free text for Linear, GitHub issue search syntax for GitHub Projects. Returns key, summary, status, type, assignee, priority, parent, description and url.",
    inputSchema: schema({ query: str('e.g. Jira: project = APP AND statusCategory = "To Do" ORDER BY priority; GitHub: is:open label:bug'), max: { type: "integer", description: "1-50, default 25" } }, ["query"]),
    run: async (args) => {
      if (!canShareBoard()) throw new Error(WITHHELD);
      return searchIssues(String(args.query), Number(args.max) || 25);
    },
  },
  {
    name: "create_issue",
    description: "Create an issue in the tracker. Only after the user has agreed to the exact summary; never create speculatively.",
    inputSchema: schema({
      project: str("Jira project key, Linear team key or GitHub owner/repo"),
      type: str("Issue type name for Jira, e.g. Task, Story, Epic; ignored by other trackers"),
      summary: str("One-line summary"),
      description: str("Plain text; blank lines separate paragraphs"),
      parent: str("Epic or parent issue key"),
    }, ["project", "summary"]),
    run: async (args) => createIssue({
      project: String(args.project), type: args.type ? String(args.type) : undefined, summary: String(args.summary),
      description: args.description ? String(args.description) : undefined, parent: args.parent ? String(args.parent) : undefined,
    }),
  },
];

/** The tracker deck's board mirrors, for prompts that name it. */
export const boardLabel = (): string => boardProvider().label;

/** The project keys on the board (APP for APP-12, repo for repo#12), so the
 *  assistant searches the right project. */
export function boardProjects(): string[] {
  return [...new Set((getBoardCache()?.issues ?? []).map((i) => /^(.+?)[-#]\d+$/.exec(i.key)?.[1] ?? i.key))];
}

// What goes wrong when one agent runs others: it does the work itself, sends
// over the user's typing, relaunches stuck tabs and leaves finished ones open.
export const COORDINATOR_RULES = [
  "When you coordinate other agents through deck:",
  "- Delegate and wait. Hand each worker one job with its goal, the files it owns, what done looks like and where to write its result; do not do the work yourself while workers run.",
  "- Start with 3 to 5 workers. Each one costs a full session; give two workers the same files only in separate worktrees.",
  "- Name each worker in start_agent and reach it with your SendMessage tool by that name; send_to_session is the fallback and refuses while the worker is busy or the user is typing.",
  "- A start_agent that reports started: false is stuck on a prompt in its tab: ping_session the user, never start it again.",
  "- Close every worker you started once it is done or superseded, with close_session; never type /exit.",
  "- Workers ask you, not the user; only you bring a question to the user, with ping_session when they need to act in a tab.",
].join("\n");

export interface JsonRpc {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Json;
}

type RpcResponse = { status: number; body?: unknown };

/** Handles one MCP request; notifications get 202 with no body. The tool set
 *  defaults to the orchestrator's; the PR review assistant serves its own. */
export async function handleMcp(message: JsonRpc, available: Tool[] = tools, caller?: string): Promise<RpcResponse> {
  const reply = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: message.id ?? null, result } });
  const fail = (code: number, text: string) => ({ status: 200, body: { jsonrpc: "2.0", id: message.id ?? null, error: { code, message: text } } });
  if (message.method.startsWith("notifications/")) return { status: 202 };
  switch (message.method) {
    case "initialize":
      return reply({
        protocolVersion: (message.params?.protocolVersion as string | undefined) ?? "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "deck", version: "1" },
        instructions: COORDINATOR_RULES,
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: available.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = available.find((t) => t.name === message.params?.name);
      if (!tool) return fail(-32602, `Unknown tool ${String(message.params?.name)}`);
      try {
        const result = await tool.run((message.params?.arguments as Json | undefined) ?? {}, { caller });
        return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 1) }] });
      } catch (error) {
        return reply({ content: [{ type: "text", text: (error as Error).message }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${message.method}`);
  }
}

export const toolNames = (): string[] => tools.map((t) => t.name);
