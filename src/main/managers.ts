import { readFileSync } from "node:fs";
import { shellQuote } from "../shared/agents.js";
import { markManager, recordParent } from "./activity.js";
import { kvGet, kvSet } from "./db.js";
import { listSessions, termPlacement } from "./sessions.js";
import { createTerm, fileTermInGroup } from "./pty.js";
import { getSettings } from "./settings.js";

// A manager is a Claude tab that runs other agents for the user. It reaches
// deck's tools at an address of its own (/api/mcp/term/<its tab>), so every
// worker it starts hangs under it in the Claude view and lands in its group.
// The user can run several managers, each with its own group of workers.

/** Manager tab -> the group its workers go in. */
const groups = new Map<string, string>();

// Which tabs are managers, their groups and their workers outlive a restart
// of deck's window: the terminals do (the pty host keeps running), so the
// roles must too, or a manager comes back as a plain tab.
const STORE = "managers";
interface Stored { groups: Record<string, string>; parents: Record<string, string>; sessions?: Record<string, string> }
const stored = (): Stored => kvGet<Stored>(STORE) ?? { groups: {}, parents: {} };
const persist = (change: (s: Stored) => void) => { const next = stored(); change(next); kvSet(STORE, next); };

/** At startup: managers and workers whose tabs are still running. */
export function restoreManagers(liveTerms: string[]): void {
  const live = new Set(liveTerms);
  const { groups: savedGroups, parents } = stored();
  const keep: Stored = { groups: {}, parents: {}, sessions: stored().sessions ?? {} };
  for (const [termId, group] of Object.entries(savedGroups)) {
    if (!live.has(termId)) continue;
    markManager(termId);
    groups.set(termId, group);
    keep.groups[termId] = group;
  }
  for (const [worker, manager] of Object.entries(parents)) {
    if (!live.has(worker)) continue;
    recordParent(worker, manager);
    keep.parents[worker] = manager;
  }
  kvSet(STORE, keep);
}

/** A worker started by a manager hangs under it, across restarts too. */
export function linkWorker(worker: string, manager: string): void {
  recordParent(worker, manager);
  if (worker !== manager) persist((s) => { s.parents[worker] = manager; });
}

/** A tab calling deck at its own address is a manager, whoever started it:
 *  one from before roles were kept, or one the user launched by hand. */
export function adoptManager(termId: string): void {
  rememberSession(termId);
  if (groups.has(termId)) return;
  const placed = termPlacement(termId).group;
  const named = placed ? getSettings().groups.find((g) => g.id === placed)?.name : undefined;
  const session = listSessions().find((x) => x.term_id === termId && x.status !== "ended");
  const group = named || session?.name || session?.title || `Manager ${++started}`;
  markManager(termId);
  groups.set(termId, group);
  persist((s) => { s.groups[termId] = group; });
  rememberSession(termId);
}

// A whole deck restart (an install) ends the terminals too. Deck reopens each
// remembered tab by resuming its conversation, so a manager's conversation
// is remembered with its group, and resuming it brings back a manager.

const bareId = (sessionId: string) => sessionId.replace(/^codex:/, "");

/** Notes the conversation behind a manager tab, once deck knows it. */
function rememberSession(termId: string): void {
  const group = groups.get(termId);
  const session = listSessions().find((x) => x.term_id === termId && x.status !== "ended" && !x.session_id.startsWith("pending:"));
  if (!group || !session || stored().sessions?.[session.session_id] === group) return;
  persist((s) => { s.sessions = { ...s.sessions, [session.session_id]: group }; });
}

/** The group of a manager whose conversation is being resumed. A
 *  conversation from before deck kept this is a manager when its transcript
 *  started workers through deck ("" when its group is not known). */
export function resumedManagerGroup(sessionId: string, transcript?: () => string | undefined): string | undefined {
  const id = bareId(sessionId);
  const saved = stored().sessions?.[id];
  if (saved) return saved;
  const file = transcript?.();
  if (!file) return undefined;
  try {
    const text = readFileSync(file, "utf8");
    // Known to be a manager; its group comes from where the tab is placed.
    return text.includes('"name":"mcp__deck__start_agent"') ? "" : undefined;
  } catch {
    return undefined;
  }
}

/** A resumed manager tab takes its role and group back. */
export function claimManagerTab(termId: string, saved: string): void {
  const placed = termPlacement(termId).group;
  const group = saved || (placed && getSettings().groups.find((g) => g.id === placed)?.name) || `Manager ${++started}`;
  markManager(termId);
  groups.set(termId, group);
  persist((s) => { s.groups[termId] = group; });
}

export function managerGroup(termId: string): string | undefined {
  return groups.get(termId);
}

export function listManagers(): { termId: string; group: string }[] {
  return [...groups].map(([termId, group]) => ({ termId, group }));
}

export const MANAGER_PROMPT = [
  "You are a manager in Deck. The user talks to you; you run worker agents for them and keep them informed.",
  "Deck's tools are yours as mcp__deck__*: start_agent starts a worker in its own tab (it lands in your group and under you in the user's Claude view), list_sessions and read_session show what workers did, SendMessage reaches a named worker, close_session closes one, ping_session asks the user to look at a tab.",
  "Split work into jobs a worker can finish alone, give each a name, the files it owns and what done looks like, then wait for results instead of doing the work yourself. Small questions you can answer by reading are fine to do directly.",
  "Keep the user's canvas board current with the deck-canvas skill: what you are doing now, the plan as steps, each worker as a step, and the decisions you need from them.",
  "The user is often away from the screen, so a question in your reply is easily missed: put every choice you need from them through ask_user (it shows a CLAUDE NEEDS YOU banner, flashes the taskbar and can reach their phone) and wait for the answer.",
  "Never throw away work on your own: closing, restarting or force-typing into a busy worker, or a costly rerun, needs the user's answer to an ask_user question first, with what is lost and what it saves; deck refuses it otherwise. A quiet worker is usually still writing.",
  "Choose each worker's model with start_agent's model. When the user asks for a different model, read it as applying to new workers and ask before replacing running ones.",
].join(" ");

/** Arguments that give the agent deck's tools at its own address. The tab id
 *  and port are read from the terminal's environment when the command runs,
 *  so they are inside double quotes; nothing else is. */
export function managerArgs(): string {
  const url = 'http://127.0.0.1:${DECK_PORT}/api/mcp/term/${DECK_TERM_ID}';
  const config = `{\\"mcpServers\\":{\\"deck\\":{\\"type\\":\\"http\\",\\"url\\":\\"${url}\\"}}}`;
  return [`--mcp-config "${config}"`, `--allowedTools ${shellQuote("mcp__deck")}`, `--append-system-prompt ${shellQuote(MANAGER_PROMPT)}`].join(" ");
}

let started = 0;

/** The name, or "<name> 2", "<name> 3" when a group already has it. */
export function freshGroupName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

export async function startManager(opts: { cwd?: string; prompt?: string; name?: string }): Promise<{ termId: string; group: string }> {
  started++;
  const name = (opts.name ?? "").trim();
  const group = freshGroupName(name || `Manager ${started}`, new Set(getSettings().groups.map((g) => g.name)));
  const meta = await createTerm({
    cwd: opts.cwd,
    agent: "claude",
    name: name || group,
    prompt: opts.prompt?.trim() || undefined,
    extraArgs: managerArgs(),
  });
  markManager(meta.id);
  groups.set(meta.id, group);
  persist((s) => { s.groups[meta.id] = group; });
  await fileTermInGroup(meta.id, group);
  return { termId: meta.id, group };
}

export function forgetManager(termId: string): void {
  groups.delete(termId);
  persist((s) => { delete s.groups[termId]; delete s.parents[termId]; });
}
