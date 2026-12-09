import type { Alert } from "../main/alerts.js";
import type { ActivityEvent, ActivityNode } from "../shared/activity.js";
import type { DeckTheme } from "../shared/themes.js";
import type { DeckPlugin, ExtensionCatalog } from "../shared/extensions.js";
import type { FileEntry, LocalFile } from "../main/files.js";
import type { Agent } from "../shared/agents.js";
import type { KeybindCommand } from "../shared/keybinds.js";
import type { TermCreateOptions } from "../main/pty.js";
import type { HistoryEntry } from "../main/history.js";
import type { ShortTitle } from "../main/titles.js";
import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
import type { ConvMessage, IndexProgress, SearchHit } from "../main/indexer.js";
import type { GithubHit, RepoDir, RepoHit } from "../main/providers.js";
import type {
  DraftComment,
  IssuePr,
  MergeMethod,
  PrActionResult,
  PrComment,
  PrDetail,
  PrStack,
  PrTimelineEvent,
  ReviewEvent,
} from "../main/github.js";
import type { GitSummary, WorkingChanges } from "../main/git.js";
import type { LinkedWorktree, RemoveResult, Worktree } from "../main/worktrees.js";
import type { InstalledVersions, ProjectRuntime } from "../main/projectRuntime.js";
import type { TermMeta, TermReplay } from "../main/pty.js";
import type { BoardCache, BoardColumnStatuses } from "../main/board/types.js";
import type { AskEvent, AskResult } from "../main/agentTurn.js";
import type { ReviewDraft, ReviewPr } from "../main/review.js";
import type { PrInbox } from "../main/prInbox.js";
import type { ServerStatus } from "../main/serverSupervisor.js";
import type { AgentSession } from "../main/sessions.js";
import type { CanvasFrame } from "../main/canvas.js";
import type { Board, BoardItem } from "../main/canvasBoard.js";
import type { DeckSettings, RememberedTab } from "../shared/settings.js";

const api = {
  /** Whether terminals run in WSL rather than PowerShell; see main/platform.ts. */
  viaWsl: process.platform === "win32" && process.env.DECK_WSL !== "0",
  /** A menu item the user picked, as the command id the keybinds use. */
  onMenuCommand: (cb: (command: KeybindCommand) => void): (() => void) => {
    const listener = (_e: unknown, command: KeybindCommand) => cb(command);
    ipcRenderer.on("menu:command", listener);
    return () => ipcRenderer.removeListener("menu:command", listener);
  },
  onSettingsChanged: (cb: (settings: DeckSettings) => void): (() => void) => {
    const listener = (_e: unknown, settings: DeckSettings) => cb(settings);
    ipcRenderer.on("settings:changed", listener);
    return () => ipcRenderer.removeListener("settings:changed", listener);
  },
  extensions: {
    get: (): Promise<ExtensionCatalog> => ipcRenderer.invoke("extensions:get"),
    openFolder: (kind: "themes" | "plugins"): Promise<void> => ipcRenderer.invoke("extensions:folder", kind),
    saveTheme: (theme: unknown): Promise<DeckTheme> => ipcRenderer.invoke("themes:save", theme),
    importTheme: (): Promise<DeckTheme | null> => ipcRenderer.invoke("themes:import"),
    installPlugin: (): Promise<DeckPlugin | null> => ipcRenderer.invoke("plugins:install"),
    enablePlugin: (root: string, enabled: boolean): Promise<void> => ipcRenderer.invoke("plugins:enable", root, enabled),
    onChanged: (cb: () => void): (() => void) => {
      const listener = () => cb();
      ipcRenderer.on("extensions:changed", listener);
      return () => ipcRenderer.removeListener("extensions:changed", listener);
    },
  },
  getSettings: (): Promise<DeckSettings> => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch: Partial<DeckSettings>): Promise<DeckSettings> =>
    ipcRenderer.invoke("settings:update", patch),
  search: {
    query: (q: string): Promise<SearchHit[]> => ipcRenderer.invoke("search:query", q),
    session: (id: string): Promise<ConvMessage[]> => ipcRenderer.invoke("search:session", id),
    repos: (q: string): Promise<RepoHit[]> => ipcRenderer.invoke("search:repos", q),
    github: (q: string): Promise<GithubHit[]> => ipcRenderer.invoke("search:github", q),
    listRepos: (): Promise<RepoDir[]> => ipcRenderer.invoke("repos:list"),
    progress: (): Promise<IndexProgress> => ipcRenderer.invoke("index:progress"),
    onProgress: (cb: (p: IndexProgress) => void): (() => void) => {
      const listener = (_e: unknown, p: IndexProgress) => cb(p);
      ipcRenderer.on("index:progress", listener);
      return () => ipcRenderer.removeListener("index:progress", listener);
    },
  },
  gh: {
    prsForIssue: (key: string): Promise<IssuePr[]> => ipcRenderer.invoke("gh:prsForIssue", key),
    onPrsChanged: (cb: (key: string, prs: IssuePr[]) => void): (() => void) => {
      const listener = (_e: unknown, key: string, prs: IssuePr[]) => cb(key, prs);
      ipcRenderer.on("prs:changed", listener);
      return () => ipcRenderer.removeListener("prs:changed", listener);
    },
    prDetail: (repo: string, n: number): Promise<PrDetail | null> =>
      ipcRenderer.invoke("gh:prDetail", repo, n),
    prStack: (repo: string, head: string, base: string, n: number): Promise<PrStack> =>
      ipcRenderer.invoke("gh:prStack", repo, head, base, n),
    prDiff: (repo: string, n: number): Promise<string> => ipcRenderer.invoke("gh:prDiff", repo, n),
    prComments: (repo: string, n: number): Promise<PrComment[]> =>
      ipcRenderer.invoke("gh:prComments", repo, n),
    prTimeline: (repo: string, n: number): Promise<PrTimelineEvent[]> =>
      ipcRenderer.invoke("gh:prTimeline", repo, n),
    review: (
      repo: string,
      n: number,
      event: ReviewEvent,
      body: string,
      comments: DraftComment[],
    ): Promise<PrActionResult> => ipcRenderer.invoke("gh:review", repo, n, event, body, comments),
    merge: (
      repo: string,
      n: number,
      method: MergeMethod,
      issueKey?: string,
    ): Promise<PrActionResult> => ipcRenderer.invoke("gh:merge", repo, n, method, issueKey),
    setFileViewed: (prId: string, path: string, viewed: boolean): Promise<PrActionResult> =>
      ipcRenderer.invoke("gh:setFileViewed", prId, path, viewed),
    autoMerge: (repo: string, n: number, method: MergeMethod): Promise<PrActionResult> =>
      ipcRenderer.invoke("gh:autoMerge", repo, n, method),
    replyToThread: (threadId: string, body: string): Promise<PrActionResult> =>
      ipcRenderer.invoke("gh:replyToThread", threadId, body),
    setThreadResolved: (threadId: string, resolved: boolean): Promise<PrActionResult> =>
      ipcRenderer.invoke("gh:setThreadResolved", threadId, resolved),
    addComment: (repo: string, n: number, body: string): Promise<PrActionResult> =>
      ipcRenderer.invoke("gh:addComment", repo, n, body),
    fileContent: (repo: string, ref: string, path: string): Promise<string | null> =>
      ipcRenderer.invoke("gh:fileContent", repo, ref, path),
  },
  board: {
    get: (): Promise<BoardCache | undefined> => ipcRenderer.invoke("board:get"),
    columns: (): Promise<BoardColumnStatuses[]> => ipcRenderer.invoke("board:columns"),
    sync: (): Promise<BoardCache | undefined> => ipcRenderer.invoke("board:sync"),
    move: (key: string, column: string): Promise<BoardCache> =>
      ipcRenderer.invoke("board:move", key, column),
    assignToMe: (key: string): Promise<BoardCache> => ipcRenderer.invoke("board:assignToMe", key),
    onChanged: (cb: (b: BoardCache | undefined) => void): (() => void) => {
      const listener = (_e: unknown, b: BoardCache | undefined) => cb(b);
      ipcRenderer.on("board:changed", listener);
      return () => ipcRenderer.removeListener("board:changed", listener);
    },
    onSyncError: (cb: (message: string) => void): (() => void) => {
      const listener = (_e: unknown, message: string) => cb(message);
      ipcRenderer.on("board:error", listener);
      return () => ipcRenderer.removeListener("board:error", listener);
    },
  },
  files: {
    list: (root: string, directory?: string): Promise<FileEntry[]> => ipcRenderer.invoke("files:list", root, directory),
    read: (root: string, file: string): Promise<LocalFile> => ipcRenderer.invoke("files:read", root, file),
    save: (root: string, file: string, contents: LocalFile): Promise<LocalFile> => ipcRenderer.invoke("files:save", root, file, contents),
  },
  project: {
    /** Runtime the folder's project runs on, or null when it has no marker. */
    runtime: (cwd: string): Promise<ProjectRuntime | null> => ipcRenderer.invoke("project:runtime", cwd),
    /** Locally installed versions of that runtime, for the version menu. */
    versions: (cwd: string): Promise<InstalledVersions | null> => ipcRenderer.invoke("project:versions", cwd),
  },
  git: {
    summary: (cwd: string): Promise<GitSummary | null> => ipcRenderer.invoke("git:summary", cwd),
    changes: (cwd: string): Promise<WorkingChanges> => ipcRenderer.invoke("git:changes", cwd),
    branches: (cwd: string): Promise<string[]> => ipcRenderer.invoke("git:branches", cwd),
  },
  sharing: {
    summary: (): Promise<{ shared: number; total: number }> => ipcRenderer.invoke("sharing:summary"),
    setCurrentProject: (cwd?: string): Promise<void> => ipcRenderer.invoke("sharing:current", cwd),
  },
  customButton: {
    run: (id: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("customButton:run", id),
  },
  worktrees: {
    /** The linked worktree the directory sits in, or null in a main checkout. */
    at: (cwd: string): Promise<Worktree | null> => ipcRenderer.invoke("worktrees:at", cwd),
    /** Every linked worktree under the repo roots, biggest first. */
    list: (): Promise<LinkedWorktree[]> => ipcRenderer.invoke("worktrees:list"),
    remove: (worktree: string, deleteBranch = false): Promise<RemoveResult> =>
      ipcRenderer.invoke("worktrees:remove", worktree, deleteBranch),
  },
  app: {
    /** Tells main this window's UI came up, which is what keeps a live build (liveReload.ts). */
    ready: (): void => ipcRenderer.send("app:ready"),
  },
  server: {
    /** Whether deck's local server (hooks, canvas, review, MCP) is listening, and on which port. */
    status: (): Promise<ServerStatus> => ipcRenderer.invoke("server:status"),
    /** Tries to bind again now rather than at the next backoff. */
    retry: (): Promise<void> => ipcRenderer.invoke("server:retry"),
    onStatus: (cb: (status: ServerStatus) => void): (() => void) => {
      const listener = (_e: unknown, status: ServerStatus) => cb(status);
      ipcRenderer.on("server:status", listener);
      return () => ipcRenderer.removeListener("server:status", listener);
    },
  },
  titles: {
    /** The short and longer names for `text`; undefined until a model has named it. */
    get: (key: string, text: string): Promise<ShortTitle | undefined> => ipcRenderer.invoke("titles:get", key, text),
    onChanged: (cb: (key: string, title: ShortTitle) => void): (() => void) => {
      const listener = (_e: unknown, key: string, title: ShortTitle) => cb(key, title);
      ipcRenderer.on("titles:changed", listener);
      return () => ipcRenderer.removeListener("titles:changed", listener);
    },
  },
  history: {
    /** Every tab deck has opened, newest first, with what its agent spent. */
    list: (): Promise<HistoryEntry[]> => ipcRenderer.invoke("history:list"),
    /** The tab in front of a focused window, or null on blur; active time is counted from this. */
    focus: (termId: string | null): void => ipcRenderer.send("history:focus", termId),
    forget: (termId?: string): Promise<void> => ipcRenderer.invoke("history:forget", termId),
    /** The latest closed tab not yet reopened, marked reopened as it is handed over. */
    takeLastClosed: (): Promise<HistoryEntry | undefined> => ipcRenderer.invoke("history:takeLastClosed"),
    reopened: (termId: string): void => ipcRenderer.send("history:reopened", termId),
  },
  sessions: {
    list: (): Promise<AgentSession[]> => ipcRenderer.invoke("sessions:list"),
    remove: (id: string): Promise<void> => ipcRenderer.invoke("sessions:remove", id),
    /** Clears a coordinator's ping on the tab, now the user has seen it. */
    unping: (termId: string): void => ipcRenderer.send("term:unping", termId),
    /** Pull requests the session opened, with their state on GitHub; `fresh` asks GitHub again. */
    pullRequests: (id: string, fresh = false): Promise<IssuePr[]> => ipcRenderer.invoke("sessions:pullRequests", id, fresh),
    onChanged: (cb: (sessions: AgentSession[]) => void): (() => void) => {
      const listener = (_e: unknown, sessions: AgentSession[]) => cb(sessions);
      ipcRenderer.on("sessions:changed", listener);
      return () => ipcRenderer.removeListener("sessions:changed", listener);
    },
    hooksInstalled: (agent: Agent = "claude"): Promise<boolean> => ipcRenderer.invoke("hooks:installed", agent),
    installHooks: (agent: Agent = "claude"): Promise<{ installed: boolean; path: string }> =>
      ipcRenderer.invoke("hooks:install", agent),
  },
  /** What agents do, call by call, for the Claude view (main/activity.ts). */
  activity: {
    list: (termId: string | null): Promise<ActivityEvent[]> => ipcRenderer.invoke("activity:list", termId),
    tree: (): Promise<ActivityNode[]> => ipcRenderer.invoke("activity:tree"),
    readFile: (file: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> => ipcRenderer.invoke("activity:readFile", file),
    onChanged: (cb: (fresh: ActivityEvent[]) => void): (() => void) => {
      const listener = (_e: unknown, fresh: ActivityEvent[]) => cb(fresh);
      ipcRenderer.on("activity:changed", listener);
      return () => ipcRenderer.removeListener("activity:changed", listener);
    },
  },
  /** "Claude needs you": questions and pings raised on every channel (main/alerts.ts). */
  alerts: {
    list: (): Promise<Alert[]> => ipcRenderer.invoke("alerts:list"),
    answer: (id: string, answer: string): Promise<boolean> => ipcRenderer.invoke("alerts:answer", id, answer),
    dismiss: (id: string): void => ipcRenderer.send("alerts:dismiss", id),
    onChanged: (cb: (alerts: Alert[]) => void): (() => void) => {
      const listener = (_e: unknown, alerts: Alert[]) => cb(alerts);
      ipcRenderer.on("alerts:changed", listener);
      return () => ipcRenderer.removeListener("alerts:changed", listener);
    },
  },
  telegram: {
    /** After the user messaged their bot: finds the chat and saves token and chat. */
    connect: (token: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> => ipcRenderer.invoke("telegram:connect", token),
    test: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("telegram:test"),
  },
  /** Views in windows of their own (see openPopout in main). */
  popout: {
    open: (kind: "claude"): Promise<void> => ipcRenderer.invoke("window:popout", kind),
    /** From a pop-out: bring the main window forward on this tab. */
    focusTab: (termId: string): void => ipcRenderer.send("window:focusTab", termId),
  },
  /** Manager sessions: Claude tabs that run their own group of workers. */
  managers: {
    start: (opts: { cwd?: string; prompt?: string; name?: string }): Promise<{ termId: string; group: string }> => ipcRenderer.invoke("managers:start", opts),
    list: (): Promise<{ termId: string; group: string }[]> => ipcRenderer.invoke("managers:list"),
  },
  ask: {
    /** One turn of the deck conversation; text also streams via onDelta. */
    send: (question: string, agent?: Agent, model?: string): Promise<AskResult> => ipcRenderer.invoke("ask:send", question, agent, model),
    reset: (): Promise<void> => ipcRenderer.invoke("ask:reset"),
    /** Answer text as it streams, and the deck tools the assistant calls. */
    onEvent: (cb: (event: AskEvent) => void): (() => void) => {
      const listener = (_e: unknown, event: AskEvent) => cb(event);
      ipcRenderer.on("ask:event", listener);
      return () => ipcRenderer.removeListener("ask:event", listener);
    },
  },
  review: {
    /** One turn of a PR's review assistant; text streams via onEvent with the PR key. */
    send: (pr: ReviewPr, question: string, agent?: Agent): Promise<AskResult> => ipcRenderer.invoke("review:send", pr, question, agent),
    reset: (repo: string, number: number): Promise<void> => ipcRenderer.invoke("review:reset", repo, number),
    onEvent: (cb: (key: string, event: AskEvent) => void): (() => void) => {
      const listener = (_e: unknown, key: string, event: AskEvent) => cb(key, event);
      ipcRenderer.on("review:event", listener);
      return () => ipcRenderer.removeListener("review:event", listener);
    },
    drafts: (repo: string, number: number): Promise<ReviewDraft[]> => ipcRenderer.invoke("review:drafts", repo, number),
    addDraft: (repo: string, number: number, draft: DraftComment): Promise<ReviewDraft[]> => ipcRenderer.invoke("review:addDraft", repo, number, draft),
    removeDraft: (repo: string, number: number, id: number): Promise<ReviewDraft[]> => ipcRenderer.invoke("review:removeDraft", repo, number, id),
    clearDrafts: (repo: string, number: number): Promise<ReviewDraft[]> => ipcRenderer.invoke("review:clearDrafts", repo, number),
    onDrafts: (cb: (repo: string, number: number, drafts: ReviewDraft[]) => void): (() => void) => {
      const listener = (_e: unknown, repo: string, number: number, drafts: ReviewDraft[]) => cb(repo, number, drafts);
      ipcRenderer.on("review:drafts", listener);
      return () => ipcRenderer.removeListener("review:drafts", listener);
    },
  },
  canvas: {
    /** The drawings an agent posted for this terminal, oldest first. */
    get: (termId: string): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:get", termId),
    clear: (termId: string): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:clear", termId),
    remove: (termId: string, id: string): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:remove", termId, id),
    /** Ticks or unticks the markdown task item on that source line of the frame. */
    toggleTask: (termId: string, id: string, line: number): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:toggleTask", termId, id, line),
    onChanged: (cb: (termId: string, frames: CanvasFrame[]) => void): (() => void) => {
      const listener = (_e: unknown, termId: string, frames: CanvasFrame[]) => cb(termId, frames);
      ipcRenderer.on("canvas:changed", listener);
      return () => ipcRenderer.removeListener("canvas:changed", listener);
    },
    /** The shared board of this terminal: the agent's plan and the person's tasks. */
    board: (termId: string): Promise<Board> => ipcRenderer.invoke("canvas:board", termId),
    tick: (termId: string, id: string): Promise<Board> => ipcRenderer.invoke("canvas:tick", termId, id),
    answer: (termId: string, id: string, answer: string): Promise<Board> => ipcRenderer.invoke("canvas:answer", termId, id, answer),
    dismiss: (termId: string, id: string): Promise<Board> => ipcRenderer.invoke("canvas:dismiss", termId, id),
    reply: (termId: string, id: string, reply: { text?: string; image?: Uint8Array; ext?: string }): Promise<Board> => ipcRenderer.invoke("canvas:reply", termId, id, reply),
    pin: (termId: string, id: string, pinned: boolean): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:pin", termId, id, pinned),
    viewed: (termId: string, id: string): Promise<CanvasFrame[]> => ipcRenderer.invoke("canvas:viewed", termId, id),
    /** The person's open tasks and decisions of every terminal. */
    userItems: (): Promise<BoardItem[]> => ipcRenderer.invoke("canvas:userItems"),
    onUserItemsChanged: (cb: (items: BoardItem[]) => void): (() => void) => {
      const listener = (_e: unknown, items: BoardItem[]) => cb(items);
      ipcRenderer.on("canvas:userItemsChanged", listener);
      return () => ipcRenderer.removeListener("canvas:userItemsChanged", listener);
    },
    onBoardChanged: (cb: (termId: string, board: Board) => void): (() => void) => {
      const listener = (_e: unknown, termId: string, board: Board) => cb(termId, board);
      ipcRenderer.on("canvas:boardChanged", listener);
      return () => ipcRenderer.removeListener("canvas:boardChanged", listener);
    },
  },
  hotkey: {
    /** The summon accelerator deck actually holds, empty when it is disabled
     *  or another app owns it. */
    registered: (): Promise<string> => ipcRenderer.invoke("hotkey:registered"),
    /** The summon hotkey was pressed, whether that showed or hid a window. */
    onSummoned: (cb: () => void): (() => void) => {
      const listener = () => cb();
      ipcRenderer.on("hotkey:summoned", listener);
      return () => ipcRenderer.removeListener("hotkey:summoned", listener);
    },
  },
  window: {
    focus: (): Promise<void> => ipcRenderer.invoke("window:focus"),
    /** The window became key, e.g. after the summon hotkey. */
    onFocused: (cb: () => void): (() => void) => {
      const listener = () => cb();
      ipcRenderer.on("window:focused", listener);
      return () => ipcRenderer.removeListener("window:focused", listener);
    },
    /** Opens another regular Deck window. */
    open: (): Promise<void> => ipcRenderer.invoke("window:new"),
    setFullScreen: (on: boolean): Promise<void> => ipcRenderer.invoke("window:fullscreen", on),
    isFullScreen: (): Promise<boolean> => ipcRenderer.invoke("window:isFullscreen"),
    /** Page zoom as a Chromium level: 0 is 100% and each level scales by 1.2.
     *  Chromium keeps it per origin, so every Deck window follows. */
    zoomLevel: (): number => webFrame.getZoomLevel(),
    setZoomLevel: (level: number): void => webFrame.setZoomLevel(level),
  },
  inbox: {
    get: (): Promise<PrInbox | undefined> => ipcRenderer.invoke("inbox:get"),
    refresh: (): Promise<PrInbox | undefined> => ipcRenderer.invoke("inbox:refresh"),
    onChanged: (cb: (inbox: PrInbox | undefined) => void): (() => void) => {
      const listener = (_e: unknown, inbox: PrInbox | undefined) => cb(inbox);
      ipcRenderer.on("inbox:changed", listener);
      return () => ipcRenderer.removeListener("inbox:changed", listener);
    },
  },
  term: {
    onCreated: (cb: (meta: TermMeta) => void): (() => void) => {
      const listener = (_e: unknown, meta: TermMeta) => cb(meta);
      ipcRenderer.on("term:created", listener);
      return () => ipcRenderer.removeListener("term:created", listener);
    },
    create: (opts?: TermCreateOptions): Promise<TermMeta> =>
      ipcRenderer.invoke("term:create", opts),
    list: (): Promise<TermMeta[]> => ipcRenderer.invoke("term:list"),
    /** Replays the terminal's recent output to this window, then streams live. */
    attach: (id: string): Promise<TermReplay> => ipcRenderer.invoke("term:attach", id),
    input: (id: string, data: string): void => ipcRenderer.send("term:input", id, data),
    resize: (id: string, cols: number, rows: number): void =>
      ipcRenderer.send("term:resize", id, cols, rows),
    kill: (id: string): void => ipcRenderer.send("term:kill", id),
    moveToWorkspace: (id: string, workspace: string): void => ipcRenderer.send("term:workspace", id, workspace),
    /** Moves a terminal between layers and groups. A group of null ungroups it. */
    place: (id: string, placement: { layer?: string; group?: string | null }): void => ipcRenderer.send("term:place", id, placement),
    /** Main asks for a tab to be brought forward (a ping notification was clicked). */
    onFocus: (cb: (id: string) => void): (() => void) => {
      const listener = (_e: unknown, id: string) => cb(id);
      ipcRenderer.on("term:focus", listener);
      return () => ipcRenderer.removeListener("term:focus", listener);
    },
    /** Main regrouped a tab on its own, when the group it was in dissolved. */
    onPlaced: (cb: (id: string, placement: { group: string | null }) => void): (() => void) => {
      const listener = (_e: unknown, id: string, placement: { group: string | null }) => cb(id, placement);
      ipcRenderer.on("term:placed", listener);
      return () => ipcRenderer.removeListener("term:placed", listener);
    },
    /** The tabs this workspace had when deck last ran. */
    remembered: (workspace?: string): Promise<RememberedTab[]> => ipcRenderer.invoke("term:remembered", workspace),
    /** Writes down the workspace's tabs, paused ones included. */
    remember: (tabs: RememberedTab[], workspace: string): void => ipcRenderer.send("term:remember", tabs, workspace),
    /** Absolute path of a file dragged in from Finder; only the preload may read it. */
    pathForFile: (file: File): string => webUtils.getPathForFile(file),
    onData: (cb: (id: string, data: string, sequence: number) => void): (() => void) => {
      const listener = (_e: unknown, id: string, data: string, sequence: number) => cb(id, data, sequence);
      ipcRenderer.on("term:data", listener);
      return () => ipcRenderer.removeListener("term:data", listener);
    },
    /** Whether a program other than the shell holds the terminal. */
    /** Whether a program holds the terminal, and which command line it is. */
    onBusy: (cb: (id: string, busy: boolean, command?: string) => void): (() => void) => {
      const listener = (_e: unknown, id: string, busy: boolean, command?: string) => cb(id, busy, command);
      ipcRenderer.on("term:busy", listener);
      return () => ipcRenderer.removeListener("term:busy", listener);
    },
    /** The shell's working directory, whenever a cd moves it. */
    onCwd: (cb: (id: string, cwd: string) => void): (() => void) => {
      const listener = (_e: unknown, id: string, cwd: string) => cb(id, cwd);
      ipcRenderer.on("term:cwd", listener);
      return () => ipcRenderer.removeListener("term:cwd", listener);
    },
    onExit: (cb: (id: string, code: number, explicitlyClosed?: boolean) => void): (() => void) => {
      const listener = (_e: unknown, id: string, code: number, explicitlyClosed?: boolean) => cb(id, code, explicitlyClosed);
      ipcRenderer.on("term:exit", listener);
      return () => ipcRenderer.removeListener("term:exit", listener);
    },
  },
};

export type DeckApi = typeof api;

contextBridge.exposeInMainWorld("deck", api);
