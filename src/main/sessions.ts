import { open } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promptTitle, sessionKey, type Agent } from "../shared/agents.js";
import { briefHeading, isInjectedPrompt, renameAt, topicSource } from "../shared/topic.js";
import { kvGet, kvSet, openDb } from "./db.js";
import { gitSummary } from "./git.js";
import type { RememberedTab } from "../shared/settings.js";
import { toWindowsPath } from "./platform.js";

// Registry of Claude Code and Codex sessions, fed by hook callbacks. Sessions
// started outside deck are tracked too — they just carry no term_id.

export type SessionStatus = "working" | "needs_input" | "needs_review" | "idle" | "ended";

export interface AgentSession {
  session_id: string;
  agent: Agent;
  cwd: string;
  title: string | null;
  /** What the tab name is made from; see shared/topic.ts. */
  topic: string | null;
  prompt_count: number;
  /** JSON array of the latest prompts. */
  recent_prompts: string;
  status: SessionStatus;
  term_id: string | null;
  transcript_path: string | null;
  issue_key: string | null;
  /** Workspace of the terminal the session ran in; null for sessions started
   *  outside deck or before workspaces existed. */
  workspace: string | null;
  /** The agent's decisions summary, set when it asks for review before pushing. */
  review_note: string | null;
  /** The name the user gave the session in the agent itself (Claude Code's /rename). */
  name: string | null;
  /** Why a coordinator pinged the user about this session; null when not pinged. */
  ping_reason: string | null;
  pinged_at: number | null;
  started_at: number;
  updated_at: number;
}

// Terminals spawned from a ticket carry the link until the session's first
// hook arrives and persists it.
const pendingLinks = new Map<string, string>();

export function linkTermToIssue(termId: string, issueKey: string): void {
  pendingLinks.set(termId, issueKey);
}

// Which workspace each live terminal belongs to. Hooks only carry the
// terminal id, so this is how sessions land in the right workspace; it is
// kept in the db because terminals outlive the main process.
const TERM_WORKSPACES_KEY = "term_workspaces";
const termWorkspaces = new Map<string, string>(Object.entries(kvGet<Record<string, string>>(TERM_WORKSPACES_KEY) ?? {}));
const saveTermWorkspaces = () => kvSet(TERM_WORKSPACES_KEY, Object.fromEntries(termWorkspaces));

export function linkTermToWorkspace(termId: string, workspace: string): void {
  if (termWorkspaces.get(termId) === workspace) return;
  termWorkspaces.set(termId, workspace);
  saveTermWorkspaces();
}

/** The workspace a terminal was opened in or moved to, as main knows it. */
export function termWorkspace(termId: string): string | undefined {
  return termWorkspaces.get(termId);
}

// Where each live terminal sits inside its workspace: which layer, and which
// group within that layer. Kept beside the workspace stamps and for the same
// reason, since terminals outlive the main process.
const TERM_PLACEMENTS_KEY = "term_placements";
export interface TermPlacement { layer?: string; group?: string }
const termPlacements = new Map<string, TermPlacement>(Object.entries(kvGet<Record<string, TermPlacement>>(TERM_PLACEMENTS_KEY) ?? {}));
const savePlacements = () => kvSet(TERM_PLACEMENTS_KEY, Object.fromEntries(termPlacements));

/** The layer and group a terminal was opened in or moved to. */
export function termPlacement(termId: string): TermPlacement {
  return termPlacements.get(termId) ?? {};
}

/** Places a terminal. A field left undefined keeps its current value; a group
 *  of null takes the terminal out of its group without moving it. */
export function placeTerm(termId: string, placement: { layer?: string; group?: string | null }): void {
  const current = termPlacement(termId);
  const next: TermPlacement = {
    layer: placement.layer ?? current.layer,
    group: placement.group === null ? undefined : (placement.group ?? current.group),
  };
  if (next.layer === current.layer && next.group === current.group) return;
  termPlacements.set(termId, next);
  savePlacements();
}

// The tabs each workspace had when deck last ran. Terminals die with a full
// quit, so this is what a layer is rebuilt from: the rows come back paused and
// start a terminal again when the user unpauses them.
const REMEMBERED_TABS_KEY = "remembered_tabs";

/** Every workspace's remembered tabs, by workspace id. */
export function rememberedTabs(): Record<string, RememberedTab[]> {
  return kvGet<Record<string, RememberedTab[]>>(REMEMBERED_TABS_KEY) ?? {};
}

/** Replaces one window's tabs in a workspace, preserving other windows. */
export function rememberTabs(workspace: string, tabs: RememberedTab[], windowSet = "main"): void {
  const remembered = rememberedTabs();
  const others = (remembered[workspace] ?? []).filter((tab) => (tab.windowSet ?? "main") !== windowSet);
  kvSet(REMEMBERED_TABS_KEY, { ...remembered, [workspace]: [...others, ...tabs.map((tab) => ({ ...tab, windowSet }))] });
}

/** Moves a terminal's sessions along with it to another workspace. */
export function moveTermSessions(termId: string, workspace: string): void {
  linkTermToWorkspace(termId, workspace);
  // Layers and groups belong to one workspace, so the terminal arrives in the
  // new workspace unplaced and falls to its first layer.
  termPlacements.delete(termId);
  savePlacements();
  openDb().prepare("UPDATE agent_sessions SET workspace = ? WHERE term_id = ?").run(workspace, termId);
  notify();
}

/** The deck-review skill posts here when the agent pauses for user
 *  verification before pushing: the tab flips to needs_review and carries
 *  the agent's decisions summary. */
export function requestReview(termId: string, note: string): void {
  const changed = openDb()
    .prepare(
      "UPDATE agent_sessions SET status = 'needs_review', review_note = ?, updated_at = ? WHERE term_id = ? AND status != 'ended'",
    )
    .run(note, Date.now(), termId).changes;
  if (changed > 0) notify();
}

/** Session rows outlive their terminals; a term_id whose terminal is gone
 *  would mislabel whatever tab later reuses it. */
export function clearTermLinks(liveTermIds: string[]): void {
  const live = new Set(liveTermIds);
  for (const id of [...termWorkspaces.keys()]) if (!live.has(id)) termWorkspaces.delete(id);
  saveTermWorkspaces();
  for (const id of [...termPlacements.keys()]) if (!live.has(id)) termPlacements.delete(id);
  savePlacements();
  const keep = liveTermIds.map(() => "?").join(",") || "''";
  openDb()
    .prepare(`UPDATE agent_sessions SET status = 'ended', term_id = NULL WHERE term_id IS NOT NULL AND term_id NOT IN (${keep})`)
    .run(...liveTermIds);
  openDb().prepare("DELETE FROM agent_sessions WHERE session_id LIKE 'pending:%' AND term_id IS NULL").run();
}

const ISSUE_KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/;

export interface HookPayload {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  prompt?: string;
  tool_name?: string;
  source?: string;
  notification_type?: string;
}

// Sessions deck itself runs (the "Ask deck" assistant) fire the same hooks
// as any other session; they are excluded so they never appear in the list
// they are describing.
const internalSessions = new Set<string>();

export function markInternalSession(id: string): void {
  internalSessions.add(id);
}

const listeners = new Set<() => void>();

export function onSessionsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notify(): void {
  for (const cb of listeners) cb();
}

/** Records the name the session was given in the agent, from its transcript.
 *  A `fallback` name (one the agent derived) never replaces an existing one. */
export function nameSession(id: string, name: string, fallback = false): void {
  const changed = openDb().prepare(`UPDATE agent_sessions SET name = ? WHERE session_id = ? AND ${fallback ? "name IS NULL" : "name IS NOT ?"}`)
    .run(...(fallback ? [name, id] : [name, id, name])).changes;
  if (changed > 0) notify();
}

// Terminals holding a pinged session, so a keystroke can be checked against
// them without a database write per key.
let pingedTerms: Set<string> | undefined;
const pinged = (): Set<string> => pingedTerms ??= new Set(
  (openDb().prepare("SELECT term_id FROM agent_sessions WHERE ping_reason IS NOT NULL AND term_id IS NOT NULL").all() as { term_id: string }[]).map((row) => row.term_id),
);

/** Flags a running session as needing the user, until they focus or type into its tab. */
export function pingSession(target: { sessionId?: string; termId?: string }, reason: string): AgentSession {
  const db = openDb();
  const session = (target.termId
    ? db.prepare("SELECT * FROM agent_sessions WHERE term_id = ? AND status != 'ended' ORDER BY updated_at DESC LIMIT 1").get(target.termId)
    : db.prepare("SELECT * FROM agent_sessions WHERE session_id = ?").get(target.sessionId ?? "")) as AgentSession | undefined;
  if (!session?.term_id || session.status === "ended") throw new Error("That session is not running in a deck terminal");
  const at = Date.now();
  db.prepare("UPDATE agent_sessions SET ping_reason = ?, pinged_at = ? WHERE session_id = ?").run(reason, at, session.session_id);
  pinged().add(session.term_id);
  notify();
  return { ...session, ping_reason: reason, pinged_at: at };
}

/** Clears the ping on a terminal's session; false when it had none. */
export function unpingTerm(termId: string): boolean {
  if (!pinged().delete(termId)) return false;
  openDb().prepare("UPDATE agent_sessions SET ping_reason = NULL, pinged_at = NULL WHERE term_id = ?").run(termId);
  notify();
  return true;
}

export function removeSession(id: string): void {
  openDb().prepare("DELETE FROM agent_sessions WHERE session_id = ?").run(id);
  notify();
}

export function getSession(id: string): AgentSession | undefined {
  return openDb().prepare("SELECT * FROM agent_sessions WHERE session_id = ?").get(id) as AgentSession | undefined;
}

export function listSessions(limit = 100): AgentSession[] {
  return openDb()
    .prepare("SELECT * FROM agent_sessions ORDER BY updated_at DESC LIMIT ?")
    .all(limit) as AgentSession[];
}

// Only notifications that block the turn on the user count as waiting.
// Claude also sends idle_prompt (a minute after a turn ended) and
// auth_success, which say nothing about the agent needing anything.
const BLOCKING_NOTIFICATIONS = new Set(["permission_prompt", "elicitation_dialog"]);

const eventStatus: Record<string, SessionStatus> = {
  SessionStart: "idle",
  UserPromptSubmit: "working",
  Notification: "needs_input",
  PermissionRequest: "needs_input",
  Interrupt: "idle",
  PreToolUse: "working",
  // A completed tool call is the proof the agent resumed after a permission
  // prompt — without it, needs_input would stick until the next Stop.
  PostToolUse: "working",
  Stop: "idle",
  SessionEnd: "ended",
};

export function applyHook(payload: HookPayload, termId: string | null, agent: Agent = "claude"): void {
  const id = payload.session_id ? sessionKey(agent, payload.session_id) : undefined;
  const status = payload.hook_event_name === "PreToolUse" && /(?:request_user_input|AskUserQuestion)/.test(payload.tool_name ?? "")
    ? "needs_input"
    : payload.hook_event_name ? eventStatus[payload.hook_event_name] : undefined;
  if (!id || !status || internalSessions.has(id)) return;
  if (payload.hook_event_name === "SessionStart" && payload.source === "compact") return;
  if (payload.hook_event_name === "Notification" && !BLOCKING_NOTIFICATIONS.has(payload.notification_type ?? "")) return;

  const db = openDb();
  const now = Date.now();
  const linked = termId ? (pendingLinks.get(termId) ?? null) : null;
  // needs_review is set mid-turn (by the deck-review skill), so the same
  // turn's own PostToolUse/Stop events must not downgrade it. It clears when
  // the user replies (UserPromptSubmit) or the session ends.
  db.prepare(
    `INSERT INTO agent_sessions (session_id, agent, cwd, status, term_id, transcript_path, issue_key, workspace, started_at, updated_at)
     VALUES (@id, @agent, @cwd, @status, @termId, @transcript, @issueKey, @workspace, @now, @now)
     ON CONFLICT(session_id) DO UPDATE SET
       status = CASE
         WHEN agent_sessions.status = 'needs_review' AND @event IN ('PreToolUse', 'PostToolUse', 'Stop', 'Interrupt')
           THEN 'needs_review'
         ELSE @status
       END,
       review_note = CASE
         WHEN @event = 'UserPromptSubmit' THEN NULL
         ELSE agent_sessions.review_note
       END,
       updated_at = @now,
       cwd = COALESCE(NULLIF(@cwd, ''), cwd),
       term_id = COALESCE(@termId, term_id),
       transcript_path = COALESCE(@transcript, transcript_path),
       issue_key = COALESCE(agent_sessions.issue_key, @issueKey),
       workspace = COALESCE(agent_sessions.workspace, @workspace)`,
  ).run({
    id,
    agent,
    // Hooks run inside WSL on Windows and report Linux paths.
    cwd: payload.cwd ? toWindowsPath(payload.cwd) : "",
    status,
    event: payload.hook_event_name,
    termId,
    transcript: payload.transcript_path ? toWindowsPath(payload.transcript_path) : null,
    issueKey: linked,
    workspace: termId ? (termWorkspaces.get(termId) ?? null) : null,
    now,
  });

  // One live session per terminal: a new session id in the same deck tab
  // supersedes whatever ran there before (e.g. `claude --resume` forks a new
  // session id and would otherwise leave the old row dangling forever).
  if (termId && payload.hook_event_name !== "SessionEnd") {
    db.prepare("DELETE FROM agent_sessions WHERE session_id = ?").run(`pending:${termId}`);
    db.prepare(
      "UPDATE agent_sessions SET status = 'ended', updated_at = ? WHERE term_id = ? AND session_id != ?",
    ).run(now, termId, id);
  }

  // The first prompt of a session becomes its title, and an issue key
  // mentioned in it links the session to that ticket.
  if (payload.hook_event_name === "UserPromptSubmit" && payload.prompt && !isInjectedPrompt(payload.prompt)) {
    db.prepare(
      "UPDATE agent_sessions SET title = COALESCE(title, ?) WHERE session_id = ?",
    ).run(promptTitle(payload.prompt), id);
    recordPrompt(id, payload.prompt);
    const key = ISSUE_KEY_RE.exec(payload.prompt)?.[0];
    if (key) {
      db.prepare(
        "UPDATE agent_sessions SET issue_key = COALESCE(issue_key, ?) WHERE session_id = ?",
      ).run(key, id);
    }
  }
  notify();
}

function recordPrompt(id: string, prompt: string): void {
  const db = openDb();
  const row = db.prepare("SELECT prompt_count, recent_prompts FROM agent_sessions WHERE session_id = ?").get(id) as Pick<AgentSession, "prompt_count" | "recent_prompts"> | undefined;
  if (!row) return;
  const count = row.prompt_count + 1;
  const recent = [...(JSON.parse(row.recent_prompts) as string[]), promptTitle(prompt)].slice(-2);
  db.prepare("UPDATE agent_sessions SET prompt_count = ?, recent_prompts = ? WHERE session_id = ?").run(count, JSON.stringify(recent), id);
  if (renameAt(count)) void refreshTopic(id, count);
}

async function refreshTopic(id: string, count: number): Promise<void> {
  const session = getSession(id);
  if (!session?.title) return;
  const [git, brief] = await Promise.all([
    session.cwd ? gitSummary(session.cwd) : null,
    session.transcript_path ? transcriptHead(session.transcript_path).then(briefHeading).catch(() => undefined) : undefined,
  ]);
  const latest = count === 1 ? [] : (JSON.parse(session.recent_prompts) as string[]);
  const topic = topicSource({ folder: session.cwd && session.cwd !== os.homedir() ? path.basename(session.cwd) : undefined, branch: git?.branch, brief, first: session.title, latest });
  openDb().prepare("UPDATE agent_sessions SET topic = ? WHERE session_id = ?").run(topic, id);
  notify();
}

/** The opening of a transcript, where SessionStart hook output is written. */
async function transcriptHead(file: string): Promise<string> {
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(256 * 1024), 0, 256 * 1024, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

export function registerAgentTerm(term: { id: string; cwd: string; agent?: Agent; sessionId?: string; prompt?: string; issueKey?: string; workspace?: string }): void {
  if (!term.agent) return;
  // A fast startup hook can arrive before the create response.
  if (openDb().prepare("SELECT 1 FROM agent_sessions WHERE term_id = ? AND status != 'ended' AND session_id NOT LIKE 'pending:%'").get(term.id)) return;
  const id = term.sessionId ?? `pending:${term.id}`;
  openDb().prepare(`INSERT INTO agent_sessions (session_id, agent, cwd, title, status, term_id, issue_key, workspace, started_at, updated_at)
    VALUES (?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET agent = excluded.agent, term_id = excluded.term_id, status = 'idle', updated_at = excluded.updated_at`)
    .run(id, term.agent, term.cwd, term.prompt ? promptTitle(term.prompt) : null, term.id, term.issueKey ?? null, term.workspace ?? termWorkspaces.get(term.id) ?? null, Date.now(), Date.now());
  notify();
}

export function updateForegroundSession(term: { id: string; cwd: string; foregroundProcess?: string; issueKey?: string }): void {
  const processName = term.foregroundProcess?.split("/").pop();
  if (processName === "codex" || processName === "claude") {
    registerAgentTerm({ id: term.id, cwd: term.cwd, agent: processName, issueKey: term.issueKey });
    return;
  }
  // Hooks own real session status. Only remove the pre-hook placeholder
  // when the agent gives the terminal back to another process.
  const changed = openDb().prepare("DELETE FROM agent_sessions WHERE session_id = ?").run(`pending:${term.id}`).changes;
  if (changed > 0) notify();
}

export function endTermSessions(termId: string): void {
  pendingLinks.delete(termId);
  termWorkspaces.delete(termId);
  saveTermWorkspaces();
  termPlacements.delete(termId);
  savePlacements();
  openDb().prepare("DELETE FROM agent_sessions WHERE session_id = ?").run(`pending:${termId}`);
  openDb().prepare("UPDATE agent_sessions SET status = 'ended', term_id = NULL, updated_at = ? WHERE term_id = ?")
    .run(Date.now(), termId);
  notify();
}
