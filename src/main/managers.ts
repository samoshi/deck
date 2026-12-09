import { shellQuote } from "../shared/agents.js";
import { markManager } from "./activity.js";
import { createTerm, fileTermInGroup } from "./pty.js";
import { getSettings } from "./settings.js";

// A manager is a Claude tab that runs other agents for the user. It reaches
// deck's tools at an address of its own (/api/mcp/term/<its tab>), so every
// worker it starts hangs under it in the Claude view and lands in its group.
// The user can run several managers, each with its own group of workers.

/** Manager tab -> the group its workers go in. */
const groups = new Map<string, string>();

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
  await fileTermInGroup(meta.id, group);
  return { termId: meta.id, group };
}

export function forgetManager(termId: string): void {
  groups.delete(termId);
}
