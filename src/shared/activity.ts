// What deck records of each agent's work, from its hooks, so the Claude view
// can show it as it happens: every tool call (with the diff of an edit), each
// prompt and turn end, and the subagents a session runs. Shared by the main
// process (which records it, see main/activity.ts) and the renderer.

export type ActivityKind = "prompt" | "tool" | "stop" | "notice" | "start" | "end";

export type ToolCategory = "read" | "edit" | "write" | "run" | "search" | "web" | "agent" | "todo" | "ask" | "mcp" | "other";

export interface ActivityDiff {
  /** The text the edit replaced; empty for a new file. */
  before: string;
  after: string;
}

export interface ActivityEvent {
  /** Unique and increasing, so the renderer can tell new from seen. */
  seq: number;
  at: number;
  termId: string | null;
  sessionId?: string;
  kind: ActivityKind;
  /** pre: the call is starting (PreToolUse); post: it finished. */
  phase?: "pre" | "post";
  /** Ties a call's pre event to its post event. */
  toolUseId?: string;
  tool?: string;
  category?: ToolCategory;
  /** One line a person reads: "Edit src/main/pty.ts", "npm test". */
  title: string;
  /** Absolute path of the file a read, edit or write touched, as the agent saw it. */
  file?: string;
  /** An Edit, MultiEdit or Write, as before and after text (capped). */
  diffs?: ActivityDiff[];
  /** A command's output or a tool's reply, capped. */
  output?: string;
  /** The call failed or the command exited non-zero. */
  failed?: boolean;
  /** Set on calls a subagent made, and on the Task call that started it. */
  subagent?: { id?: string; type?: string; description?: string };
  /** A todo list the agent wrote (TodoWrite). */
  todos?: { content: string; status: string }[];
}

export interface ActivityNode {
  termId: string;
  title: string;
  status: string;
  /** The tab that started this one with start_agent, when known. */
  parent?: string;
  manager: boolean;
  group?: string;
  /** The tool call in flight, if any. */
  current?: string;
  /** Subagents seen in this session, newest first. */
  subagents: { id: string; type?: string; description?: string; running: boolean; at: number }[];
  edits: number;
  lastAt: number;
}

const CATEGORY: Record<string, ToolCategory> = {
  Read: "read", NotebookRead: "read", LS: "read",
  Edit: "edit", MultiEdit: "edit", NotebookEdit: "edit",
  Write: "write",
  Bash: "run", BashOutput: "run", KillShell: "run", KillBash: "run", PowerShell: "run",
  Grep: "search", Glob: "search", ToolSearch: "search",
  WebFetch: "web", WebSearch: "web",
  Task: "agent", Agent: "agent", SendMessage: "agent",
  TodoWrite: "todo",
  AskUserQuestion: "ask",
};

export function toolCategory(tool: string | undefined): ToolCategory {
  if (!tool) return "other";
  if (tool.startsWith("mcp__")) return "mcp";
  return CATEGORY[tool] ?? "other";
}

/** The file name and the folder it sits in, which is what a glance needs. */
export function shortPath(file: string): string {
  const parts = file.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join("/");
}
