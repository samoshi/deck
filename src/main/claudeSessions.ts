import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Agent, AgentLaunch } from "../shared/agents.js";
import { homeDir } from "./platform.js";

// Claude Code saves each conversation as ~/.claude/projects/<folder>/<id>.jsonl.
// A tab whose conversation never got anything into it may have no file, and
// `claude --resume <id>` then refuses with "No conversation found".

/** Whether Claude has a conversation saved under this id. Errs towards yes:
 *  only a readable projects folder without the file counts as no, because
 *  starting a new conversation under an id that is already taken fails. */
export function claudeConversationExists(id: string, home = homeDir()): boolean {
  const projects = path.join(home, ".claude", "projects");
  const file = `${id}.jsonl`;
  try {
    return fs.readdirSync(projects, { withFileTypes: true })
      .some((entry) => entry.isDirectory() && fs.existsSync(path.join(projects, entry.name, file)));
  } catch {
    return true;
  }
}

/** How an agent tab starts. Claude starts under an id deck picks, so the tab
 *  resumes into the same conversation even when no hook ever reached deck;
 *  hooks still take over when they report (after a /clear, say). A resume
 *  whose conversation was never saved starts afresh under that id instead
 *  of failing. Codex is left as it was. */
export function agentLaunch(
  agent: Agent | undefined,
  sessionId: string | undefined,
  conversationExists: (id: string) => boolean = claudeConversationExists,
): Pick<AgentLaunch, "sessionId" | "newSessionId"> {
  if (agent !== "claude") return { sessionId };
  if (!sessionId) return { newSessionId: randomUUID() };
  return conversationExists(sessionId) ? { sessionId } : { newSessionId: sessionId };
}
