import { terminalEnv } from "./ptyEnv.js";
import { clearPings } from "./alerts.js";
import { agentLaunch } from "./claudeSessions.js";
import { agentCommand, agentUpdateCommand, sessionAgent, sessionKey, type AgentLaunch } from "../shared/agents.js";
import { app, BrowserWindow, ipcMain, Notification, type WebContents } from "electron";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expandHome, forwardToWsl, homeDir, viaWsl, terminalProcess, toWslPath } from "./platform.js";
import { serverPort } from "./port.js";
import type { ClientMessage, HostMessage, SpawnRequest, TermMeta as HostTermMeta } from "./ptyHost.js";
import { claimManagerTab, managerArgs, resumedManagerGroup } from "./managers.js";
import { transcriptPath } from "./indexer.js";
import { clearTermLinks, linkTermToIssue, linkTermToWorkspace, moveTermSessions, placeTerm, registerAgentTerm, endTermSessions, unpingTerm, rememberTabs, rememberedTabs, termPlacement, termWorkspace, updateForegroundSession } from "./sessions.js";
import { getSettings, updateSettings } from "./settings.js";
import { closeMissing, noteTabs, recordClose, recordOpen } from "./history.js";
import { groupNamed, pruneGroups, workspaceOf, type RememberedTab } from "../shared/settings.js";
import { LegacyAgentDetector } from "./legacyAgentDetection.js";
import { shellArgs, userShell } from "./userShell.js";
import { isWindows } from "../shared/platform.js";
import { isTerminalReport } from "../shared/terminalReports.js";

/** The tab set each renderer shows. Every window keeps its own terminals, so
 *  each one gets its own set; the summon panel is the exception, sharing the
 *  first window's unless it is configured to keep its own tabs. The mode is
 *  read per call so switching it moves the panel's tabs without a restart. */
const windowSets = new WeakMap<WebContents, string>();
export function setWindowSet(contents: WebContents, set: string): void {
  windowSets.set(contents, set);
}
export function windowSetOf(contents: WebContents): string {
  const set = windowSets.get(contents) ?? "main";
  return set === "panel" && getSettings().windowMode !== "panel-own-tabs" ? "main" : set;
}

function windowFocused(contents: WebContents): boolean {
  return BrowserWindow.fromWebContents(contents)?.isFocused() ?? false;
}

/** Terminals belong to the workspace they were opened in or moved to, and to
 *  the tab set of the window that opened them. Main's own record of the
 *  workspace wins over the host's: a host surviving a dev restart may predate
 *  the stamp. A terminal from before tab sets existed has none, and belongs to
 *  the first window. */
function visibleTo(contents: WebContents, meta: TermMeta): boolean {
  const { activeWorkspace, workspaces } = getSettings();
  if (workspaceOf(termWorkspace(meta.id) ?? meta.workspace, workspaces) !== activeWorkspace) return false;
  return (meta.windowSet ?? "main") === windowSetOf(contents);
}

/** A terminal as a window sees it: the host's metadata, plus where main has
 *  placed it inside its workspace. Placement is main's alone, so the renderer
 *  reads it from here rather than from the host. */
export interface TermMeta extends HostTermMeta {
  layer?: string;
  group?: string;
}

/** The host's record of a terminal with main's placement folded in. */
function placed(meta: HostTermMeta): TermMeta {
  return { ...meta, ...termPlacement(meta.id) };
}

/** Scrollback of a pty plus the size it was rendered at. */
export interface TermReplay {
  buffer: string;
  sequence: number;
  cols: number;
  rows: number;
}

// Terminals run in a detached pty host (ptyHost.ts) so they outlive this
// process: dev watch-restarts, ⌘R and closed windows all just reattach.

function startCwd(requested?: string): string {
  for (const candidate of [requested, getSettings().defaultCwd]) {
    if (!candidate) continue;
    const dir = expandHome(candidate);
    if (fs.existsSync(dir)) return dir;
  }
  return homeDir();
}

export interface TermCreateOptions extends AgentLaunch {
  cwd?: string;
  /** Command to run instead of the login shell (e.g. `claude --resume <id>`). */
  command?: string;
  /** Ticket this terminal was spawned for — links its agent session. */
  issueKey?: string;
  windowSet?: string;
  /** Layer the terminal opens in; the active one when left out. */
  layer?: string;
  /** Group within that layer, when the tab is being opened inside one. */
  group?: string;
  /** Close the tab when the agent exits instead of dropping to a shell. */
  closeOnExit?: boolean;
  /** Workspace the terminal belongs to; the active one when left out. A
   *  manager's workers go in the manager's, whatever is on screen. */
  workspace?: string;
}

function spawnRequest(opts: TermCreateOptions): SpawnRequest {
  const agent = opts.agent ?? (opts.sessionId ? sessionAgent(opts.sessionId) : opts.prompt ? getSettings().defaultAgent : undefined);
  const requested = opts.sessionId && agent ? sessionKey(agent, opts.sessionId) : opts.sessionId;
  const launch = agent ? agentLaunch(agent, requested) : { sessionId: requested };
  // Only a resumed conversation is known to deck as a session up front; a
  // new one stays a placeholder until its first hook, and the tab reads its
  // id from the command (see the renderer's store).
  const sessionId = launch.sessionId;
  const command = agent ? agentCommand({ agent, ...launch, prompt: opts.prompt, name: opts.name, extraArgs: opts.extraArgs, model: opts.model }) : opts.command;
  const cwd = startCwd(opts.cwd);
  // PowerShell cannot run the upgrade line; bash in WSL can.
  const canUpdate = Boolean(agent && command && getSettings().updateAgentsOnLaunch && (!isWindows || viaWsl));
  const line = canUpdate ? `${agentUpdateCommand(agent!, toWslPath(app.getPath("userData")))}; ${command}` : command;
  const keepShell = !opts.closeOnExit;
  return {
    // The tab drops back to the prompt when the command exits, unless it is
    // a worker that should close with its agent. In WSL the shell is bash
    // behind wsl.exe (see platform.ts).
    ...(viaWsl ? terminalProcess(line, cwd, { keepShell }) : { shell: userShell, args: shellArgs(line, { keepShell }) }),
    cwd,
    // conpty cannot start in a \wsl.localhost folder; wsl.exe --cd gets
    // the real one, so the Windows-side start folder only has to exist.
    ptyCwd: viaWsl && cwd.startsWith("\\") ? os.homedir() : undefined,
    env: forwardToWsl({
      ...terminalEnv(process.env),
      // Start from the system baseline like Terminal.app, so the login
      // shell's own profile builds PATH. Inheriting an already-built PATH
      // makes "add if missing" guards in rc files skip their prepends,
      // resolving different binaries than the user's real terminal.
      // Windows has no login shell; its PATH comes whole from the registry,
      // and wsl.exe builds its own from the Linux profile.
      ...(isWindows ? {} : { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }),
      TERM_PROGRAM: "deck",
      COLORTERM: "truecolor",
      // Agent hooks read the port from here, so they report to the deck
      // instance that spawned the terminal and not to another channel's.
      DECK_PORT: String(serverPort()),
    }, ["DECK_PORT", "DECK_TERM_ID", "TERM_PROGRAM", "COLORTERM"]),
    command,
    agent,
    sessionId,
    prompt: opts.prompt,
    issueKey: opts.issueKey,
    windowSet: opts.windowSet,
    workspace: opts.workspace ?? getSettings().activeWorkspace,
  };
}

type Reply = Extract<HostMessage, { req: number }>;
type Request = Extract<ClientMessage, { req: number }>;
type RequestBody = Request extends infer R ? (R extends Request ? Omit<R, "req"> : never) : never;

class PtyHostClient {
  private socket?: net.Socket;
  private connecting?: Promise<net.Socket>;
  private nextReq = 1;
  private readonly pending = new Map<number, (reply: Reply) => void>();
  /** The renderer currently showing each terminal; set on attach. */
  private readonly owners = new Map<string, Set<WebContents>>();
  private readonly sequences = new Map<string, number>();

  // Windows has no unix sockets; a named pipe per userData dir keeps the dev
  // and installed channels apart the same way. Pipe names are machine-wide,
  // and renaming this one would orphan the terminals of a running pty host.
  private readonly socketPath = isWindows
    ? `\\\\.\\pipe\\deck-pty-${createHash("sha1").update(app.getPath("userData")).digest("hex").slice(0, 12)}`
    : path.join(app.getPath("userData"), "pty.sock");
  private readonly logPath = path.join(app.getPath("userData"), "pty-host.log");

  async request<T extends Reply["type"]>(msg: RequestBody, onReply?: () => void): Promise<Extract<Reply, { type: T }>> {
    const socket = await this.connect();
    const req = this.nextReq++;
    return new Promise((resolve) => {
      this.pending.set(req, (reply) => { onReply?.(); resolve(reply as Extract<Reply, { type: T }>); });
      socket.write(JSON.stringify({ ...msg, req }) + "\n");
    });
  }

  send(msg: Exclude<ClientMessage, { req: number }>): void {
    void this.connect().then((socket) => socket.write(JSON.stringify(msg) + "\n"));
  }

  /** Attaches a renderer: it receives the replayed buffer, then live data. */
  async attach(id: string, owner: WebContents): Promise<TermReplay> {
    const owners = this.owners.get(id) ?? new Set<WebContents>();
    owners.add(owner);
    this.owners.set(id, owners);
    let sequence = 0;
    // Capture the replay boundary synchronously while reading the socket.
    // Renderers discard queued live chunks already included in this replay.
    const { buffer, cols, rows } = await this.request<"attached">({ type: "attach", id }, () => {
      sequence = this.sequences.get(id) ?? 0;
    });
    return { buffer, sequence, cols, rows };
  }

  private connect(): Promise<net.Socket> {
    if (this.socket && !this.socket.destroyed) return Promise.resolve(this.socket);
    this.connecting ??= this.connectOrSpawn().finally(() => (this.connecting = undefined));
    return this.connecting;
  }

  private async connectOrSpawn(): Promise<net.Socket> {
    for (let attempt = 0; ; attempt++) {
      try {
        return this.wire(await this.dial());
      } catch (err) {
        if (attempt >= 40) throw err;
        if (attempt === 0) this.spawnHost((err as NodeJS.ErrnoException).code);
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  private dial(): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);
      socket.once("connect", () => resolve(socket));
      socket.once("error", reject);
    });
  }

  private spawnHost(reason: string | undefined): void {
    // ECONNREFUSED means the file outlived its host; a new host can't bind
    // over it.
    if (reason === "ECONNREFUSED" && !isWindows) fs.rmSync(this.socketPath, { force: true });
    const log = fs.openSync(this.logPath, "a");
    // The Electron binary as plain Node keeps the electron-rebuilt node-pty
    // ABI-compatible; detached so our exit (or SIGKILL) never reaches it.
    const child = spawn(process.execPath, [path.join(import.meta.dirname, "ptyHost.js"), this.socketPath], {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    child.unref();
    fs.closeSync(log);
  }

  private wire(socket: net.Socket): net.Socket {
    this.socket = socket;
    let buffered = "";
    socket.on("data", (chunk) => {
      buffered += chunk.toString();
      let nl: number;
      while ((nl = buffered.indexOf("\n")) >= 0) {
        const line = buffered.slice(0, nl);
        buffered = buffered.slice(nl + 1);
        if (line) this.handle(JSON.parse(line) as HostMessage);
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      // Host gone: every terminal went with it.
      for (const id of this.owners.keys()) {
        endTermSessions(id);
        for (const cb of exitListeners) cb(id);
        for (const window of BrowserWindow.getAllWindows()) window.webContents.send("term:exit", id, -1);
      }
      this.sequences.clear();
      this.owners.clear();
      this.pending.clear();
      this.socket = undefined;
    });
    return socket;
  }

  private handle(msg: HostMessage): void {
    if ("req" in msg) {
      const resolve = this.pending.get(msg.req);
      this.pending.delete(msg.req);
      resolve?.(msg);
      return;
    }
    if (msg.type === "foreground") {
      updateForegroundSession(msg.meta);
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send("term:busy", msg.meta.id, msg.meta.busy ?? false, msg.meta.foregroundCommand);
      return;
    }
    if (msg.type === "cwd") {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send("term:cwd", msg.id, msg.cwd);
      return;
    }
    if (msg.type === "exit") {
      const explicitlyClosed = closedByUser.delete(msg.id);
      endTermSessions(msg.id);
      this.owners.delete(msg.id);
      for (const cb of exitListeners) cb(msg.id);
      recordClose(msg.id);
      schedulePrune();
      // Every window lists the tab, not only the ones that displayed it.
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send("term:exit", msg.id, msg.code, explicitlyClosed);
      return;
    }
    const owners = this.owners.get(msg.id);
    const sequence = (this.sequences.get(msg.id) ?? 0) + 1;
    this.sequences.set(msg.id, sequence);
    for (const owner of owners ?? []) {
      if (owner.isDestroyed()) { owners?.delete(owner); continue; }
      owner.send("term:data", msg.id, msg.data, sequence);
    }
  }
}

let client: PtyHostClient | undefined;

// Main is the one place that sees every window's terminals, so it is the one
// that can tell a group is down to a single tab. Debounced because a split
// writes the group, places its source and opens the second tab in quick
// succession, and the group must not be judged half way through that.
let pruneTimer: ReturnType<typeof setTimeout> | undefined;
function schedulePrune(): void {
  clearTimeout(pruneTimer);
  pruneTimer = setTimeout(() => void prune().catch(() => undefined), 500);
}

async function prune(): Promise<void> {
  if (!client) return;
  const settings = getSettings();
  if (!settings.groups.length) return;
  const { terms } = await client.request<"list">({ type: "list" });
  const live = terms.filter((meta) => workspaceOf(termWorkspace(meta.id) ?? meta.workspace, settings.workspaces) === settings.activeWorkspace);
  const liveIds = new Set(terms.map((meta) => meta.id));
  const remembered = rememberedTabs()[settings.activeWorkspace] ?? [];
  const paused = remembered.filter((tab) => !liveIds.has(tab.id));
  const { groups, moves } = pruneGroups(settings.groups, [
    ...live.map((meta) => ({ id: meta.id, group: termPlacement(meta.id).group })),
    ...paused.map((tab) => ({ id: tab.id, group: tab.group })),
  ]);
  if (groups.length === settings.groups.length && !moves.length) return;
  for (const { id, group } of moves) if (liveIds.has(id)) placeTerm(id, { group });
  const pausedMoves = new Map(moves.map(({ id, group }) => [id, group ?? undefined]));
  if (paused.some((tab) => pausedMoves.has(tab.id))) {
    // Each window's tabs are remembered apart, so each is written back apart.
    for (const windowSet of new Set(remembered.map((tab) => tab.windowSet ?? "main"))) {
      const tabs = remembered.filter((tab) => (tab.windowSet ?? "main") === windowSet);
      rememberTabs(settings.activeWorkspace, tabs.map((tab) => pausedMoves.has(tab.id) ? { ...tab, group: pausedMoves.get(tab.id) } : tab), windowSet);
    }
  }
  const next = updateSettings({ groups });
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("settings:changed", next);
    for (const { id, group } of moves) window.webContents.send("term:placed", id, { group });
  }
}
let stopLegacyDetection: (() => void) | undefined;
const exitListeners = new Set<(id: string) => void>();
const closedByUser = new Set<string>();

function startLegacyDetection(host: PtyHostClient): () => void {
  const detector = new LegacyAgentDetector();
  let stopped = false;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scan = async () => {
    try {
      const { terms } = await host.request<"list">({ type: "list" });
      const changes = await detector.scan(terms);
      if (!stopped) for (const term of changes) updateForegroundSession(term);
      failed = false;
    } catch {
      // Do not log process output: it may contain environment values.
      if (!failed) console.warn("Could not inspect agents in the older terminal host.");
      failed = true;
    } finally {
      if (!stopped) timer = setTimeout(() => void scan(), 1000);
    }
  };
  void scan();
  return () => { stopped = true; clearTimeout(timer); };
}

/** Fires when a terminal's process exits (or the host goes away with it). */
export function onTermExit(cb: (id: string) => void): () => void {
  exitListeners.add(cb);
  return () => exitListeners.delete(cb);
}

export async function startPtyHost(): Promise<void> {
  client = new PtyHostClient();
  const { terms } = await client.request<"list">({ type: "list" });
  // Terminals that lived through the restart keep their ticket link and
  // session rows; only the ones that didn't get unlinked.
  for (const t of terms) if (t.issueKey) linkTermToIssue(t.id, t.issueKey);
  clearTermLinks(terms.map((t) => t.id));
  closeMissing(terms.map((t) => t.id));
  for (const t of terms) if (t.workspace && !termWorkspace(t.id)) linkTermToWorkspace(t.id, t.workspace);
  for (const term of terms) if (term.foregroundProcess) updateForegroundSession(term);
  // Hosts that predate foreground reporting are a macOS-era thing; ps is too.
  if (!isWindows) stopLegacyDetection = startLegacyDetection(client);

  ipcMain.handle("term:create", (event, opts: TermCreateOptions = {}) => createTerm({ ...opts, windowSet: windowSetOf(event.sender) }));
  ipcMain.handle("term:list", async (event): Promise<TermMeta[]> => {
    const { terms } = await client!.request<"list">({ type: "list" });
    return terms.filter((meta) => visibleTo(event.sender, meta)).map(placed);
  });
  ipcMain.handle("term:attach", (event, id: string) => client!.attach(id, event.sender));
  // A ping clears only once the user can have seen it: in a focused window,
  // and for input, only real typing, not the terminal's own replies.
  ipcMain.on("term:input", (event, id: string, data: string) => {
    const typed = !isTerminalReport(data);
    if (windowFocused(event.sender) && typed) { unpingTerm(id); clearPings(id); }
    if (typed) lastUserInput.set(id, Date.now());
    client!.send({ type: "input", id, data });
  });
  ipcMain.on("term:unping", (event, id: string) => {
    if (windowFocused(event.sender)) { unpingTerm(id); clearPings(id); }
  });
  ipcMain.on("term:resize", (_e, id: string, cols: number, rows: number) =>
    client!.send({ type: "resize", id, cols, rows }),
  );
  ipcMain.on("term:kill", (_e, id: string) => killTerm(id));
  // The terminal keeps running; it just lists under the other workspace from
  // now on, its sessions with it.
  ipcMain.on("term:workspace", (_e, id: string, workspace: string) => {
    client!.send({ type: "workspace", id, workspace });
    moveTermSessions(id, workspace);
    schedulePrune();
  });
  // Layers and groups are the renderer's to arrange; main only remembers where
  // each terminal was put, since the tab list is rebuilt from scratch on reload.
  ipcMain.on("term:place", (_e, id: string, placement: { layer?: string; group?: string | null }) => {
    placeTerm(id, placement);
    schedulePrune();
  });
  // Terminals die with a full quit, so the window also writes down what its
  // tabs were; that is what the next start brings back, paused.
  ipcMain.handle("term:remembered", (event, workspace = getSettings().activeWorkspace) =>
    (rememberedTabs()[workspace] ?? []).filter((tab) => (tab.windowSet ?? "main") === windowSetOf(event.sender)));
  ipcMain.on("term:remember", (event, tabs: RememberedTab[], workspace: string) => {
    if (!getSettings().workspaces.some((item) => item.id === workspace)) return;
    rememberTabs(workspace, tabs, windowSetOf(event.sender));
    noteTabs(workspace, tabs);
    schedulePrune();
  });
}

/** Opens a terminal (optionally running an agent) and tells every window about it. */
/** Ids of the terminals the pty host runs now. */
export async function liveTermIds(): Promise<string[]> {
  if (!client) return [];
  const { terms } = await client.request<"list">({ type: "list" });
  return terms.map((meta) => meta.id);
}

export async function createTerm(opts: TermCreateOptions = {}): Promise<TermMeta> {
  // Resuming a manager's conversation (deck reopening its tabs after a
  // restart) brings it back with deck's tools, not as a plain session.
  const managerGroup = opts.sessionId && sessionAgent(opts.sessionId) === "claude" && (opts.agent ?? "claude") === "claude" && !opts.extraArgs
    ? resumedManagerGroup(opts.sessionId, () => transcriptPath("claude", opts.sessionId!))
    : undefined;
  if (managerGroup !== undefined) opts = { ...opts, extraArgs: managerArgs() };
  const spawn = spawnRequest(opts);
  const reply = await client!.request<"created">({ type: "create", spawn });
  // Hosts surviving a dev restart may predate structured agent metadata.
  const meta: TermMeta = { ...reply.meta, agent: spawn.agent, sessionId: spawn.sessionId, prompt: spawn.prompt, workspace: spawn.workspace };
  if (meta.issueKey) linkTermToIssue(meta.id, meta.issueKey);
  if (meta.workspace) linkTermToWorkspace(meta.id, meta.workspace);
  // A terminal opens in the layer and group that are on screen, so a new tab
  // lands where the user is looking rather than at the top of the sidebar.
  const settings = getSettings();
  const home = settings.workspaces.find((w) => w.id === spawn.workspace);
  const { activeLayer, groups } = home ?? settings;
  const group = opts.group && groups.some((g) => g.id === opts.group && g.layer === (opts.layer ?? activeLayer)) ? opts.group : undefined;
  placeTerm(meta.id, { layer: opts.layer ?? activeLayer, group });
  meta.layer = opts.layer ?? activeLayer;
  meta.group = group;
  if (managerGroup !== undefined) claimManagerTab(meta.id, managerGroup);
  registerAgentTerm(meta);
  recordOpen({ ...meta, cwd: spawn.cwd });
  for (const window of BrowserWindow.getAllWindows()) if (visibleTo(window.webContents, meta)) window.webContents.send("term:created", meta);
  return meta;
}

// Held until clicked or closed: macOS drops the click of a notification
// that has been garbage collected.
const pingNotices = new Set<Notification>();

/** Tells the user, outside deck, that a tab needs them; clicking it brings
 *  deck forward on that tab. */
export function announcePing(termId: string, title: string, reason: string): void {
  if (!Notification.isSupported()) return;
  const notice = new Notification({ title: `${title} needs you`, body: reason });
  pingNotices.add(notice);
  notice.on("close", () => pingNotices.delete(notice));
  notice.on("click", () => {
    pingNotices.delete(notice);
    const window = BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed());
    if (!window) return;
    window.show();
    window.focus();
    app.focus({ steal: true });
    window.webContents.send("term:focus", termId);
  });
  notice.show();
}

/** Files a running terminal under the group called `name` in its layer,
 *  making the group if needed; an empty name takes it out of its group. */
export async function fileTermInGroup(termId: string, name: string): Promise<{ term_id: string; group: string | null }> {
  const { terms } = await client!.request<"list">({ type: "list" });
  if (!terms.some((meta) => meta.id === termId)) throw new Error(`No running deck terminal ${termId}`);
  const settings = getSettings();
  const workspace = workspaceOf(termWorkspace(termId), settings.workspaces);
  if (workspace !== settings.activeWorkspace) throw new Error(`Terminal ${termId} is in another workspace; groups can be set only in the active one`);
  let next = settings;
  let group: string | null = null;
  if (name.trim()) {
    const layer = termPlacement(termId).layer ?? settings.activeLayer;
    const named = groupNamed(settings.groups, layer, name, () => `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    if (named.group.own) throw new Error(`"${named.group.name}" is the user's own group; file agent tabs under another name`);
    next = updateSettings({ groups: named.groups });
    group = named.group.id;
  }
  placeTerm(termId, { group });
  for (const window of BrowserWindow.getAllWindows()) {
    if (next !== settings) window.webContents.send("settings:changed", next);
    window.webContents.send("term:placed", termId, { group });
  }
  schedulePrune();
  return { term_id: termId, group: group && name.trim() };
}

const lastUserInput = new Map<string, number>();

/** Whether the user typed into the terminal within the last `ms`, so an
 *  agent's message would land in their half-written line. */
export function userTypedWithin(id: string, ms: number): boolean {
  return Date.now() - (lastUserInput.get(id) ?? 0) < ms;
}

/** Types into a terminal as one bracketed paste, then submits; agents fold a
 *  trailing newline into pasted text, so Enter has to be its own keystroke.
 *  A one-line slash command is typed plainly: pasted, it is sent as a message
 *  and never runs. */
export function sendToTerm(id: string, text: string): void {
  const command = /^\/\S[^\n]*$/.test(text);
  client!.send({ type: "input", id, data: command ? text : `\x1b[200~${text}\x1b[201~` });
  setTimeout(() => client!.send({ type: "input", id, data: "\r" }), 200);
}

/** Ends a terminal and its process; the exit event closes the tab everywhere. */
export function killTerm(id: string): void {
  // Closed on purpose (the user, or a coordinator's close_session), so the
  // tab is not kept for recovery.
  closedByUser.add(id);
  endTermSessions(id);
  lastUserInput.delete(id);
  client!.send({ type: "kill", id });
  recordClose(id);
  schedulePrune();
}

/** Packaged quit takes the shells along; in dev they stay for the restart. */
export function stopPtyHost(): void {
  stopLegacyDetection?.();
  if (app.isPackaged) client?.send({ type: "shutdown" });
}
