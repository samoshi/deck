import fs from "node:fs";
import { toolCategory, shortPath, type ActivityDiff, type ActivityEvent, type ActivityNode } from "../shared/activity.js";
import { toWindowsPath } from "./platform.js";

// What every agent tab is doing, call by call, kept from the hooks so the
// Claude view can show it live: the timeline, the diff of each edit, the
// files touched, and which tab started which. In memory only: it is a view of
// the work in progress, and the transcripts stay the record.

/** A hook's stdin, with the fields deck's session tracking ignores. */
export interface ActivityPayload {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  tool_use_id?: string;
  message?: string;
  notification_type?: string;
  /** Set by newer Claude Code on calls a subagent makes. */
  agent_id?: string;
  agent_type?: string;
}

const PER_TERM = 600;
const TOTAL = 3000;
/** A long file or a long log is cut: the view shows the gist, the file stays on disk. */
const CAP = 24_000;

let seq = 0;
const events: ActivityEvent[] = [];
const listeners = new Set<(fresh: ActivityEvent[]) => void>();
let pending: ActivityEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;

/** Tabs started by another tab's start_agent, worker -> manager. */
const parents = new Map<string, string>();
/** Tabs started as managers. */
const managers = new Set<string>();
/** Calls in flight per tab, by tool_use_id (or tool name when there is none). */
const inFlight = new Map<string, Map<string, ActivityEvent>>();
/** Subagents per tab, by id. */
const subagents = new Map<string, Map<string, ActivityNode["subagents"][number]>>();

const cap = (text: string, max = CAP) => (text.length > max ? `${text.slice(0, max)}\n… ${text.length - max} more characters` : text);
const str = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value, null, 1));

function responseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (!response || typeof response !== "object") return "";
  const r = response as Record<string, unknown>;
  // Bash replies with stdout and stderr; most others with content or a file.
  if ("stdout" in r || "stderr" in r) return [str(r.stdout), str(r.stderr)].filter(Boolean).join("\n");
  if (typeof r.content === "string") return r.content;
  if (Array.isArray(r.content)) return r.content.map((part) => (part && typeof part === "object" && "text" in part ? str((part as { text: unknown }).text) : "")).join("\n");
  if (r.file && typeof r.file === "object" && "content" in (r.file as object)) return str((r.file as { content: unknown }).content);
  return str(response);
}

function failed(response: unknown): boolean {
  if (!response || typeof response !== "object") return false;
  const r = response as Record<string, unknown>;
  return r.is_error === true || r.interrupted === true || (typeof r.exitCode === "number" && r.exitCode !== 0) || r.success === false;
}

/** The person-readable line for a tool call. */
function describe(tool: string, input: Record<string, unknown>): { title: string; file?: string } {
  const file = typeof input.file_path === "string" ? input.file_path : typeof input.notebook_path === "string" ? input.notebook_path : undefined;
  switch (tool) {
    case "Read": return { title: `Read ${shortPath(file ?? "")}`, file };
    case "Edit": case "MultiEdit": case "NotebookEdit": return { title: `Edit ${shortPath(file ?? "")}`, file };
    case "Write": return { title: `Write ${shortPath(file ?? "")}`, file };
    case "Bash": case "PowerShell": return { title: str(input.description) || firstLine(str(input.command)) };
    case "Grep": return { title: `Search for ${firstLine(str(input.pattern))}${input.path ? ` in ${shortPath(str(input.path))}` : ""}` };
    case "Glob": return { title: `Find ${str(input.pattern)}` };
    case "WebFetch": return { title: `Open ${str(input.url)}` };
    case "WebSearch": return { title: `Search the web for ${str(input.query)}` };
    case "Task": case "Agent": return { title: `Subagent: ${str(input.description) || str(input.subagent_type) || "task"}` };
    case "SendMessage": return { title: `Message ${str(input.to)}` };
    case "TodoWrite": return { title: "Update the todo list" };
    case "AskUserQuestion": return { title: "Ask the user" };
    case "Skill": return { title: `Use the ${str(input.skill) || str(input.command) || "a"} skill` };
    case "ToolSearch": return { title: `Load tools: ${firstLine(str(input.query))}` };
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
      return { title: mcp ? `${mcp[1]}: ${mcp[2].replace(/_/g, " ")}` : tool };
    }
  }
}

/** "Background task finished: <its summary>" for a task-notification. */
export function taskNotice(prompt: string): string | undefined {
  if (!prompt.startsWith("<task-notification>")) return undefined;
  const field = (name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(prompt)?.[1]?.trim();
  const summary = field("summary") ?? field("description");
  const status = field("status");
  return `Background task ${status && status !== "completed" ? status : "finished"}${summary ? `: ${firstLine(summary)}` : ""}`;
}

/** A pasted block shows as its text, without the wrapper tags. */
export function cleanPrompt(prompt: string): string {
  return prompt.replace(/<\/?pasted_content[^>]*>\n?/g, "").trim();
}

const firstLine = (text: string) => {
  const line = text.split("\n")[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
};

function diffsOf(tool: string, input: Record<string, unknown>): ActivityDiff[] | undefined {
  if (tool === "Edit") return [{ before: cap(str(input.old_string)), after: cap(str(input.new_string)) }];
  if (tool === "MultiEdit" && Array.isArray(input.edits)) {
    return (input.edits as Record<string, unknown>[]).map((edit) => ({ before: cap(str(edit.old_string)), after: cap(str(edit.new_string)) }));
  }
  if (tool === "Write") return [{ before: "", after: cap(str(input.content)) }];
  if (tool === "NotebookEdit") return [{ before: "", after: cap(str(input.new_source)) }];
  return undefined;
}

function push(event: ActivityEvent): void {
  events.push(event);
  // Trim the oldest of this tab past its share, then the oldest overall.
  const mine = events.filter((e) => e.termId === event.termId);
  if (mine.length > PER_TERM) events.splice(events.indexOf(mine[0]), 1);
  if (events.length > TOTAL) events.splice(0, events.length - TOTAL);
  pending.push(event);
  flushTimer ??= setTimeout(flush, 150);
}

function flush(): void {
  flushTimer = undefined;
  const fresh = pending;
  pending = [];
  if (fresh.length) for (const listener of listeners) listener(fresh);
}

/** Records one hook call. Returns the event it made, if any. */
export function recordActivity(payload: ActivityPayload, termId: string | null): ActivityEvent | undefined {
  const name = payload.hook_event_name;
  const base = { at: Date.now(), termId, sessionId: payload.session_id };
  const key = termId ?? `session:${payload.session_id ?? "?"}`;
  const subagent = payload.agent_id ? { id: payload.agent_id, type: payload.agent_type } : undefined;
  switch (name) {
    case "UserPromptSubmit": {
      const prompt = str(payload.prompt).trim();
      if (!prompt) return undefined;
      // Claude Code hands a finished background task back as a "prompt"; it
      // is news about the work, not something the user typed.
      const notice = taskNotice(prompt);
      if (notice) {
        const event: ActivityEvent = { ...base, seq: ++seq, kind: "notice", title: notice };
        push(event);
        return event;
      }
      const event: ActivityEvent = { ...base, seq: ++seq, kind: "prompt", title: cap(cleanPrompt(prompt), 4000) };
      push(event);
      return event;
    }
    case "PreToolUse":
    case "PostToolUse": {
      const tool = payload.tool_name ?? "tool";
      const input = payload.tool_input ?? {};
      const { title, file } = describe(tool, input);
      const callId = payload.tool_use_id ?? `${tool}:${title}`;
      const calls = inFlight.get(key) ?? new Map<string, ActivityEvent>();
      inFlight.set(key, calls);
      const isTask = tool === "Task" || tool === "Agent";
      if (name === "PreToolUse") {
        const event: ActivityEvent = { ...base, seq: ++seq, kind: "tool", phase: "pre", toolUseId: payload.tool_use_id, tool, category: toolCategory(tool), title, file, subagent };
        if (isTask) {
          event.subagent = { id: payload.tool_use_id, type: str(input.subagent_type) || undefined, description: str(input.description) || undefined };
          const running = subagents.get(key) ?? new Map();
          running.set(payload.tool_use_id ?? title, { id: payload.tool_use_id ?? title, type: event.subagent.type, description: event.subagent.description, running: true, at: base.at });
          subagents.set(key, running);
        }
        calls.set(callId, event);
        push(event);
        return event;
      }
      calls.delete(callId);
      const response = payload.tool_response;
      const event: ActivityEvent = {
        ...base, seq: ++seq, kind: "tool", phase: "post", toolUseId: payload.tool_use_id, tool, category: toolCategory(tool), title, file, subagent,
        diffs: diffsOf(tool, input),
        failed: failed(response),
      };
      if (tool === "Bash" || tool === "PowerShell") event.output = cap(`$ ${str(input.command)}\n${responseText(response)}`);
      else if (event.category === "search" || event.category === "web" || event.category === "mcp" || isTask) event.output = cap(responseText(response), 8000);
      if (tool === "TodoWrite" && Array.isArray(input.todos)) {
        event.todos = (input.todos as Record<string, unknown>[]).map((todo) => ({ content: str(todo.content), status: str(todo.status) || "pending" }));
      }
      if (isTask) {
        event.subagent = { id: payload.tool_use_id, type: str(input.subagent_type) || undefined, description: str(input.description) || undefined };
        const entry = subagents.get(key)?.get(payload.tool_use_id ?? title);
        if (entry) entry.running = false;
      }
      push(event);
      return event;
    }
    case "Stop": {
      inFlight.get(key)?.clear();
      const event: ActivityEvent = { ...base, seq: ++seq, kind: "stop", title: "Turn ended" };
      push(event);
      return event;
    }
    case "Notification": {
      const message = str(payload.message);
      if (!message || payload.notification_type === "idle_prompt") return undefined;
      const event: ActivityEvent = { ...base, seq: ++seq, kind: "notice", title: message };
      push(event);
      return event;
    }
    case "SessionStart": {
      const event: ActivityEvent = { ...base, seq: ++seq, kind: "start", title: "Session started" };
      push(event);
      return event;
    }
    case "SessionEnd": {
      inFlight.delete(key);
      const event: ActivityEvent = { ...base, seq: ++seq, kind: "end", title: "Session ended" };
      push(event);
      return event;
    }
    default:
      return undefined;
  }
}

/** Oldest first; every tab when termId is null. */
export function listActivity(termId: string | null = null, limit = 600): ActivityEvent[] {
  const scoped = termId === null ? events : events.filter((e) => e.termId === termId);
  return scoped.slice(-limit);
}

export function onActivity(listener: (fresh: ActivityEvent[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recordParent(worker: string, manager: string): void {
  if (worker !== manager) parents.set(worker, manager);
}

export function parentOf(termId: string): string | undefined {
  return parents.get(termId);
}

export function markManager(termId: string): void {
  managers.add(termId);
}

export function isManager(termId: string): boolean {
  return managers.has(termId);
}

/** Forgets a closed tab's live state; its timeline stays until it ages out. */
export function forgetTerm(termId: string): void {
  inFlight.delete(termId);
  subagents.delete(termId);
  managers.delete(termId);
}

export interface TabInfo {
  termId: string;
  title: string;
  status: string;
  group?: string;
}

/** One node per agent tab, for the Agents view and the Managers dock. */
export function activityTree(tabs: TabInfo[]): ActivityNode[] {
  return tabs.map((tab) => {
    const mine = events.filter((e) => e.termId === tab.termId);
    const current = [...(inFlight.get(tab.termId)?.values() ?? [])].at(-1);
    return {
      termId: tab.termId,
      title: tab.title,
      status: tab.status,
      parent: parents.get(tab.termId),
      manager: managers.has(tab.termId),
      group: tab.group,
      current: current?.title,
      subagents: [...(subagents.get(tab.termId)?.values() ?? [])].sort((a, b) => b.at - a.at),
      edits: mine.filter((e) => e.phase === "post" && (e.category === "edit" || e.category === "write")).length,
      lastAt: mine.at(-1)?.at ?? 0,
    };
  });
}

/** A file an agent touched, for the Files and Live views. Paths come as the
 *  agent saw them (Linux paths under WSL). Text files only, and capped. */
export function readActivityFile(file: string): { ok: true; text: string } | { ok: false; error: string } {
  // Only what an agent touched: this is a view of the work, not a file browser.
  if (!events.some((e) => e.file === file)) return { ok: false, error: "No agent touched that file" };
  try {
    const local = toWindowsPath(file);
    const stat = fs.statSync(local);
    if (!stat.isFile()) return { ok: false, error: "Not a file" };
    if (stat.size > 2_000_000) return { ok: false, error: "Too large to show (over 2 MB)" };
    const text = fs.readFileSync(local, "utf8");
    if (text.includes("\u0000")) return { ok: false, error: "A binary file" };
    return { ok: true, text };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Tests start clean. */
export function resetActivity(): void {
  seq = 0;
  events.length = 0;
  pending = [];
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = undefined;
  parents.clear();
  managers.clear();
  inFlight.clear();
  subagents.clear();
}
