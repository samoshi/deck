import type { Agent } from "../shared/agents.js";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SERVER_PORT } from "./port.js";
import { homeDir, viaWsl } from "./platform.js";
import CANVAS_SKILL_TEXT from "./deckCanvasSkill.md?raw";
import CANVAS_CLI_TEXT from "./canvasCli.sh?raw";

// Merges deck's session-tracking hooks into ~/.claude/settings.json, so every
// Claude Code session on the machine reports lifecycle events to deck. The
// curl times out fast and swallows failure: a dead deck never blocks Claude.

const CLAUDE_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "Notification",
  // Pre as well as post, so the Claude view shows a call while it runs.
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SessionEnd",
];

const MARKER = "/api/hook";

// One settings.json serves every deck channel, so the port comes from the
// terminal rather than from install time: each terminal carries the port of
// the deck that spawned it, and a shell outside deck falls back to the
// installed app's.
function hookCommand(agent: Agent): string {
  return `curl -s -m 3 -X POST "http://127.0.0.1:\${DECK_PORT:-${DEFAULT_SERVER_PORT}}/api/hook" -H 'x-deck-term: '"$DECK_TERM_ID" -H 'x-deck-agent: ${agent}' -H 'Content-Type: application/json' --data-binary @- >/dev/null || true`;
}

interface HookGroup {
  matcher?: string;
  hooks: { type: string; command: string }[];
}

// A model-invoked skill: Claude triggers it whenever it pauses to ask the
// user to verify changes before committing/pushing, and it reports the
// decision summary to deck so the tab flips to "needs review".
const SKILL = `---
name: deck-review
description: Use whenever you pause to ask the user to review or verify changes before committing, pushing, or opening a PR. Marks the deck terminal tab as "needs review" and shows your decision summary next to the diff. Only works inside a deck terminal ($DECK_TERM_ID set).
---

You are about to ask the user to verify your changes. Before writing that
message:

1. Compose a short markdown summary of the decisions and choices you made —
   highlight questionable ones: assumptions, trade-offs, anything with a
   reasonable alternative approach.
2. Write the summary to a temp file and send it to deck:

   \`\`\`bash
   cat > /tmp/deck-review-note.md <<'NOTE'
   <your summary>
   NOTE
   curl -s -m 3 -X POST "http://127.0.0.1:\${DECK_PORT:-${DEFAULT_SERVER_PORT}}/api/review" -H "x-deck-term: $DECK_TERM_ID" --data-binary @/tmp/deck-review-note.md >/dev/null || true
   \`\`\`

   Skip this silently if $DECK_TERM_ID is empty.
3. Then present the same summary to the user and ask for verification. Do
   not commit, push, or open the PR until the user explicitly confirms.
`;

// A second model-invoked skill: the agent keeps the canvas board next to the
// terminal current (see canvasBoard.ts) through a small CLI installed beside
// it, and hears the person's ticks by blocking on `canvas wait`.
const canvasCli = (agent: Agent) => path.join(agentHome(agent), "skills", "deck-canvas", "canvas");
// The agent reads the path in its own shell: on Windows that is WSL, where
// the home deck writes through \\wsl.localhost is plain ~, and a file
// written from Windows may not carry the executable bit, so it runs via sh.
const tildePath = (file: string) => {
  const home = homeDir();
  const rel = (file.startsWith(home) ? `~${file.slice(home.length)}` : file).replace(/\\/g, "/");
  return viaWsl ? `sh ${rel}` : rel;
};
export const canvasSkill = (cli: string) => CANVAS_SKILL_TEXT.replaceAll("__CLI__", cli);
// A Windows checkout may hand the script over with CRLF, which sh refuses.
export const CANVAS_CLI = CANVAS_CLI_TEXT.replace(/\r\n/g, "\n").replaceAll("__PORT__", String(DEFAULT_SERVER_PORT));

/** The skills deck installs, as each agent should read them. */
export const skillsFor = (agent: Agent): Record<string, string> => ({ "deck-review": SKILL, "deck-canvas": canvasSkill(tildePath(canvasCli(agent))) });
/** Claude's skills; a function, since on Windows the home is asked of WSL. */
export const claudeSkills = (): Record<string, string> => skillsFor("claude");

function writeIfChanged(file: string, text: string, mode?: number): void {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) {
    if (mode !== undefined) fs.chmodSync(file, mode);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode !== undefined ? { mode } : undefined);
  if (mode !== undefined) fs.chmodSync(file, mode);
}

/** A skill folder that is a link (the user keeps their own copy in a repo of
 *  their own) is theirs, and deck does not write through it. Windows cannot
 *  even stat a Linux link over \\wsl.localhost (EISDIR), so a folder deck
 *  cannot look at counts as theirs too. */
function ownedByUser(dir: string): boolean {
  try {
    return fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  } catch {
    return true;
  }
}

function installSkills(agent: Agent): void {
  for (const [name, text] of Object.entries(skillsFor(agent))) {
    const dir = path.join(agentHome(agent), "skills", name);
    try {
      if (ownedByUser(dir)) continue;
      writeIfChanged(path.join(dir, "SKILL.md"), text);
      if (name === "deck-canvas") writeIfChanged(canvasCli(agent), CANVAS_CLI, 0o755);
    } catch (err) {
      // A skill is a nicety; the hooks are what deck needs, so they go on.
      console.error(`deck: skipped the ${name} skill`, err);
    }
  }
}

// Claude adds a UserPromptSubmit hook's output to its context, so what the
// person did on the canvas board since the agent last looked reaches it with
// their next message. It prints nothing when there is nothing.
const INBOX_MARKER = "/api/canvas/inbox";
const inboxCommand = () => `[ -z "$DECK_TERM_ID" ] || curl -sf -m 2 "http://127.0.0.1:\${DECK_PORT:-${DEFAULT_SERVER_PORT}}${INBOX_MARKER}" -H 'x-deck-term: '"$DECK_TERM_ID" || true`;

const CODEX_EVENTS = ["SessionStart", "UserPromptSubmit", "PermissionRequest", "PreToolUse", "PostToolUse", "Stop", "Interrupt", "SessionEnd"];

function agentHome(agent: Agent): string {
  return agent === "codex" ? process.env.CODEX_HOME ?? path.join(homeDir(), ".codex") : path.join(homeDir(), ".claude");
}

function hooksPath(agent: Agent): string {
  return path.join(agentHome(agent), agent === "codex" ? "hooks.json" : "settings.json");
}

export function installHooks(agent: Agent = "claude"): { installed: boolean; path: string } {
  installSkills(agent);
  const file = hooksPath(agent);
  const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const hooks = settings.hooks ?? {};
  let changed = false;
  for (const event of agent === "codex" ? CODEX_EVENTS : CLAUDE_EVENTS) {
    const groups: HookGroup[] = hooks[event] ?? [];
    const command = hookCommand(agent);
    // An older deck baked its port into the URL; rewrite those commands
    // instead of leaving a second hook pointing at one channel.
    const installed = groups.flatMap((group) => group.hooks ?? []).filter((hook) => hook.command?.includes(MARKER));
    if (installed.length) {
      for (const hook of installed) {
        if (hook.command === command) continue;
        hook.command = command;
        changed = true;
      }
    } else {
      groups.push({ hooks: [{ type: "command", command }] });
      hooks[event] = groups;
      changed = true;
    }
  }
  if (agent === "claude") {
    const groups: HookGroup[] = hooks.UserPromptSubmit ?? [];
    const inbox = groups.flatMap((group) => group.hooks ?? []).filter((hook) => hook.command?.includes(INBOX_MARKER));
    if (!inbox.length) {
      groups.push({ hooks: [{ type: "command", command: inboxCommand() }] });
      hooks.UserPromptSubmit = groups;
      changed = true;
    }
    for (const hook of inbox) if (hook.command !== inboxCommand()) { hook.command = inboxCommand(); changed = true; }
  }
  if (changed) {
    settings.hooks = hooks;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }
  return { installed: changed, path: file };
}

export function hooksInstalled(agent: Agent = "claude"): boolean {
  const file = hooksPath(agent);
  return fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(MARKER);
}
