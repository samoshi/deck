// Keep first: names the channel before any module reads userData.
import { devIcon } from "./devChannel.js";
import {
  startExtensions,
  stopExtensions,
  onExtensionsChanged,
  onActiveThemeChanged,
  writeActiveTheme,
  extensionCatalog,
  saveTheme,
  importTheme,
  installPlugin,
  enablePlugin,
  openExtensionFolder,
} from "./extensions.js";
import {
  listFiles,
  readLocalFile,
  saveLocalFile,
  type LocalFile,
} from "./files.js";
import type { Agent } from "../shared/agents.js";
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  Tray,
} from "electron";
import fs from "node:fs";
import path from "node:path";
import appIcon from "../../resources/icon.png?asset";
import trayIcon from "../../resources/trayTemplate.png?asset";
import trayIcon2x from "../../resources/trayTemplate@2x.png?asset";
import type { DeckSettings } from "../shared/settings.js";
import { askDeck, resetAsk } from "./ask.js";
import { sendLinksToBrowser } from "./links.js";
import type { AskEvent } from "./agentTurn.js";
import { startAutoFix } from "./autofix.js";
import {
  getPrInbox,
  onPrInboxChanged,
  refreshPrInbox,
  startPrInbox,
  stopPrInbox,
} from "./prInbox.js";
import { hooksInstalled, installHooks } from "./hooksInstall.js";
import {
  getIndexProgress,
  onIndexProgress,
  searchConversations,
  sessionMessages,
  startIndexer,
} from "./indexer.js";
import { sharingSummary, setCurrentProject } from "./sharing.js";
import { installAppMenu } from "./menu.js";
import { listRepos, searchGithub, searchRepos } from "./providers.js";
import {
  setWindowSet,
  startPtyHost,
  stopPtyHost,
  onTermExit, liveTermIds } from "./pty.js";
import { onServerStatus, retryServer, serverStatus, startServer, stopServer } from "./server.js";
import {
  addDrafts,
  askReview,
  clearDrafts,
  getDrafts,
  onDraftsChanged,
  removeDraft,
  resetReview,
  type ReviewPr,
} from "./review.js";
import {
  mergePr,
  addPrComment,
  enableAutoMerge,
  fileContent,
  prComments,
  prDetail,
  prStack,
  prDiff,
  prTimeline,
  replyToThread,
  setPrFileViewed,
  setThreadResolved,
  submitPrReview,
  type DraftComment,
  type MergeMethod,
  type ReviewEvent,
} from "./github.js";
import { installedVersions, projectRuntime } from "./projectRuntime.js";
import { gitBranches, gitSummary, repoRoot, workingChanges } from "./git.js";
import { invalidateSweep, listLinkedWorktrees, pruneWorktrees, removeWorktree, worktreeAt } from "./worktrees.js";
import { onPrsChanged, prsForIssue, startPrWarmer } from "./issuePrs.js";
import {
  afterPrMerged,
  assignIssueToMe,
  fetchBoardColumns,
  getBoardCache,
  moveIssue,
  onBoardChanged,
  onBoardSyncError,
  startBoardSync,
  syncBoard,
  syncBoardIfStale,
} from "./board/board.js";
import { listSessions, onSessionsChanged, removeSession, termPlacement } from "./sessions.js";
import { activityTree, forgetTerm, listActivity, onActivity, readActivityFile } from "./activity.js";
import { forgetManager, listManagers, restoreManagers, startManager } from "./managers.js";
import { answerAlert, configureAlerts, dismissAlert, listAlerts } from "./alerts.js";
import { findChat, tellOnTelegram } from "./telegram.js";
import { clearFrames, getFrames, markViewed, onCanvasChanged, pinFrame, removeFrame, toggleTask, updateFrame } from "./canvas.js";
import { answerItem, clearBoard, dismissItem, getBoard, getUserItems, onBoardChanged as onCanvasBoardChanged, onUserItemsChanged, replyItem, tickItem } from "./canvasBoard.js";
import { invalidateSessionPullRequests, sessionPullRequests } from "./sessionPrs.js";
import { registerCustomButtons } from "./customButtons.js";
import { getSettings, updateSettings } from "./settings.js";
import { titleFor } from "./titles.js";
import { onLiveChanged, rendererIndex, startLiveReload } from "./liveReload.js";
import { forgetHistory, listHistory, markReopened, noteSessions, setFocus, takeLastClosed } from "./history.js";
import { isMac } from "../shared/platform.js";

/** Which action brought a window up. Mapped to a window role by windowMode. */
type EntryPoint = "hotkey" | "manual";
type WindowRole = "main" | "panel";

const wins = new Map<WindowRole, BrowserWindow>();
/** Role is how the hotkey and tray find a window; the tab set is which
 *  terminals it shows. Extra windows share main's role and nothing else. */
const windowRoles = new WeakMap<BrowserWindow, WindowRole>();
let windowSetCount = 0;
/** Windows currently shown as a quake panel; they hide again on blur. */
const quakeWins = new WeakSet<BrowserWindow>();
/** Regular bounds of a window while it is docked as a quake panel, so a Dock
 *  or tray open brings back a normal window instead of the panel. */
const normalBounds = new WeakMap<BrowserWindow, Electron.Rectangle>();
/** Height the user dragged the quake panel to, kept until the app quits so a
 *  resize survives hide/summon but every launch starts from the setting. */
let quakeHeightRatio: number | undefined;
let tray: Tray | undefined;
let registeredHotkey: string | undefined;
/** How far a new window sits from the one it was opened from, like the Mac title-bar cascade. */
const CASCADE_OFFSET = 24;

function roleFor(entry: EntryPoint): WindowRole {
  return entry === "hotkey" && getSettings().windowMode !== "shared"
    ? "panel"
    : "main";
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows())
    w.webContents.send(channel, ...args);
}

/** One timestamped line in deck-main.log, beside the userData it describes. */
function logMain(line: string): void {
  console.log(line);
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "deck-main.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // nothing left to do
  }
}

// Surface main-process crashes instead of dying silently.
function logFatal(kind: string, err: unknown): void {
  logMain(`${kind}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
}
process.on("uncaughtException", (err) => logFatal("uncaught", err));
process.on("unhandledRejection", (err) => logFatal("unhandled-rejection", err));

// Single instance: a second `deck` just summons the existing window. Dev-mode
// watch restarts need the opposite — the NEW instance must win, because the
// tray keeps the old one alive through electron-vite's terminate signal.
if (app.isPackaged) {
  if (!app.requestSingleInstanceLock()) app.quit();
  else app.on("second-instance", () => showWindow(roleFor("manual")));
} else {
  process.on("SIGTERM", () => app.quit());
  process.on("SIGINT", () => app.quit());
  const pidFile = path.join(app.getPath("userData"), "dev.pid");
  try {
    const old = Number(fs.readFileSync(pidFile, "utf8"));
    if (old && old !== process.pid) process.kill(old, "SIGKILL");
  } catch {
    // no previous instance
  }
  fs.writeFileSync(pidFile, String(process.pid));
}

// Pop-outs: a view in a window of its own, for a second screen. They show
// deck's views only, never terminals, so they hold no pty and need no window
// set; one window per kind, brought forward when asked for again.
const popouts = new Map<string, BrowserWindow>();

function openPopout(kind: "claude"): void {
  const open = popouts.get(kind);
  if (open && !open.isDestroyed()) { open.show(); open.focus(); return; }
  const win = new BrowserWindow({
    width: 980,
    height: 780,
    minWidth: 420,
    minHeight: 320,
    show: false,
    title: "Deck: Claude view",
    backgroundColor: "#0c0c0e",
    ...(isMac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: { color: "#00000000", symbolColor: "#a1a1aa", height: 36 } }),
    webPreferences: { preload: path.join(import.meta.dirname, "../preload/index.mjs"), sandbox: false },
  });
  popouts.set(kind, win);
  win.on("ready-to-show", () => win.show());
  win.on("closed", () => popouts.delete(kind));
  sendLinksToBrowser(win.webContents);
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#popout=${kind}`);
  else void win.loadFile(rendererIndex(), { hash: `popout=${kind}` });
}

function createWindow(role: WindowRole, from?: BrowserWindow, set: string = role): BrowserWindow {
  // A window opened from another one cascades down and right of it like any
  // Mac app, and starts over at the top-left of its screen when out of room.
  let bounds: Partial<Electron.Rectangle> = {};
  if (from) {
    const origin =
      (quakeWins.has(from) && normalBounds.get(from)) || from.getBounds();
    const { workArea } = screen.getDisplayMatching(origin);
    const fits =
      origin.x + CASCADE_OFFSET + origin.width <= workArea.x + workArea.width &&
      origin.y + CASCADE_OFFSET + origin.height <= workArea.y + workArea.height;
    bounds = fits
      ? {
          ...origin,
          x: origin.x + CASCADE_OFFSET,
          y: origin.y + CASCADE_OFFSET,
        }
      : { ...origin, x: workArea.x, y: workArea.y };
  }
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    ...bounds,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: "#0c0c0e",
    // The titlebar is deck's own; macOS insets its traffic lights into it,
    // Windows and Linux overlay their window controls on its right end.
    ...(isMac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: { color: "#00000000", symbolColor: "#a1a1aa", height: 44 } }),
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.mjs"),
      // ESM preload scripts require an unsandboxed renderer.
      sandbox: false,
    },
  });

  wins.set(role, win);
  windowRoles.set(win, role);
  setWindowSet(win.webContents, set);
  win.on("ready-to-show", () => win.show());
  win.on("blur", () => {
    if (quakeWins.has(win) && getSettings().summonHideOnBlur) hideWindow(win);
  });
  // The role entry follows focus, so the hotkey and tray target the window
  // last used, and a closed entry hands over to a surviving window of its role.
  // Unhiding the app does not always fire a DOM focus event, so the renderer is
  // told to put the caret back in the terminal from here.
  win.on("focus", () => {
    wins.set(role, win);
    win.webContents.send("window:focused");
    syncBoardIfStale();
  });
  win.on("closed", () => {
    if (wins.get(role) !== win) return;
    const sibling = BrowserWindow.getAllWindows().find(
      (other) => other !== win && windowRoles.get(other) === role,
    );
    if (sibling) wins.set(role, sibling);
    else wins.delete(role);
  });
  sendLinksToBrowser(win.webContents);

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(rendererIndex());
  }
  return win;
}

/** Shows the role's window either docked as a quake panel (hotkey) or as a
 *  regular window (Dock, tray, second launch), like Warp's Dock click never
 *  opening its dedicated hotkey window. */
function showWindow(role: WindowRole, quake = false): void {
  const w = wins.get(role) ?? createWindow(role);
  if (quake) {
    dockToTop(w);
    quakeWins.add(w);
  } else if (quakeWins.has(w)) {
    quakeWins.delete(w);
    const bounds = normalBounds.get(w);
    if (bounds) w.setBounds(bounds);
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  app.focus({ steal: true });
  w.webContents.focus();
}

function hideWindow(w: BrowserWindow): void {
  if (quakeWins.has(w)) {
    const bounds = w.getBounds();
    quakeHeightRatio =
      bounds.height / screen.getDisplayMatching(bounds).workArea.height;
  }
  quakeWins.delete(w);
  w.hide();
  // Only leave the app when no other deck window stays visible. Elsewhere
  // hiding the window already hands focus back.
  if (isMac && BrowserWindow.getAllWindows().every((other) => !other.isVisible()))
    app.hide();
}

/** Warp-style quake panel: full width, docked to the top of the screen the
 *  cursor is on. The window itself persists, so it reopens where you left. */
function dockToTop(w: BrowserWindow): void {
  if (!quakeWins.has(w)) normalBounds.set(w, w.getBounds());
  const { workArea } = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  );
  const ratio = quakeHeightRatio ?? getSettings().summonHeightRatio;
  w.setBounds({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: Math.round(workArea.height * Math.min(Math.max(ratio, 0.2), 1)),
  });
}

function toggleWindow(entry: EntryPoint): void {
  const role = roleFor(entry);
  const win = wins.get(role);
  if (win?.isVisible() && win.isFocused()) {
    hideWindow(win);
  } else {
    showWindow(role, entry === "hotkey" && getSettings().summonDockToTop);
  }
}

/** (Re)registers the summon hotkey from settings; unregisters when disabled. */
function applyHotkey(): void {
  if (registeredHotkey) {
    globalShortcut.unregister(registeredHotkey);
    registeredHotkey = undefined;
  }
  const { summonHotkey, summonHotkeyEnabled } = getSettings();
  if (!summonHotkeyEnabled) return;
  // Onboarding waits for the press to confirm the hotkey reaches deck at all.
  const summon = () => {
    broadcast("hotkey:summoned");
    toggleWindow("hotkey");
  };
  // Electron throws on a malformed accelerator; leaving it unregistered lets
  // the settings update through and shows up as a conflict in onboarding.
  try {
    if (globalShortcut.register(summonHotkey, summon)) registeredHotkey = summonHotkey;
  } catch {
    // nothing to register
  }
}

/** Accessory apps have no Dock tile and are skipped by Cmd-Tab, yet still
 *  show windows and take focus when summoned. */
function applyDockVisibility(): void {
  if (!app.dock) return;
  if (getSettings().hideFromDock) app.dock.hide();
  else if (!app.dock.isVisible()) app.dock.show();
}

function trayImage(): Electron.NativeImage {
  // The black template glyph would vanish on a dark Windows taskbar.
  if (!isMac) return nativeImage.createFromPath(appIcon).resize({ width: 16, height: 16 });
  // Template images are tinted by macOS to match the menu bar theme. The @2x
  // file is attached explicitly so Retina bars get the sharp version.
  const icon = nativeImage.createFromPath(trayIcon);
  icon.addRepresentation({
    scaleFactor: 2,
    dataURL: nativeImage.createFromPath(trayIcon2x).toDataURL(),
  });
  icon.setTemplateImage(true);
  return icon;
}

function createTray(): void {
  tray = new Tray(trayImage());
  tray.setToolTip("Deck");
  tray.on("click", () => toggleWindow("manual"));
  // Off macOS there is no menu bar and closing the window only hides it, so
  // the tray's menu is the one way to quit Deck short of killing it; a kill
  // skips will-quit, which leaves the pty host and its shells running.
  if (!isMac) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Show Deck", click: () => showWindow(roleFor("manual")) },
      { type: "separator" },
      { label: "Quit Deck", click: () => app.quit() },
    ]));
  }
}

app.whenReady().then(async () => {
  app.dock?.setIcon(nativeImage.createFromPath(devIcon ?? appIcon));
  // Terminals are handed the server's port, so windows (which bring tabs
  // back) open only once the first round of binding is over. It starts ahead
  // of the pty host so a host that fails cannot take the server with it.
  const serverReady = startServer({ stateFile: path.join(app.getPath("userData"), "server.json"), log: logMain });
  onServerStatus((status) => broadcast("server:status", status));
  ipcMain.handle("server:status", () => serverStatus());
  ipcMain.handle("server:retry", () => retryServer());
  // A host that cannot be reached, or never answers, used to stop startup
  // right here: no window, no tray, a Deck process doing nothing. Now the
  // failure is logged and said, and the rest of Deck comes up.
  try {
    await Promise.race([
      startPtyHost(),
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error("the pty host did not answer within 20 seconds")), 20_000)),
    ]);
  } catch (err) {
    logFatal("starting the pty host", err);
    void dialog.showMessageBox({
      type: "error",
      message: "Deck could not start its terminals",
      detail: `${err instanceof Error ? err.message : String(err)}\n\nDetails are in pty-host.log and deck-main.log in ${app.getPath("userData")}.`,
    });
  }
  // Managers and their workers keep their roles across a window restart.
  void liveTermIds().then(restoreManagers).catch((err) => console.error("deck: restoring managers", err));
  startLiveReload();
  onLiveChanged(installAppMenu);
  startIndexer();
  startExtensions();
  onExtensionsChanged(() => broadcast("extensions:changed"));
  writeActiveTheme(getSettings().theme);
  onActiveThemeChanged((theme) => {
    if (getSettings().theme === theme) return;
    broadcast("settings:changed", updateSettings({ theme }));
  });
  ipcMain.handle("extensions:get", () => extensionCatalog());
  ipcMain.handle("extensions:folder", (_e, kind: "themes" | "plugins") =>
    openExtensionFolder(kind),
  );
  ipcMain.handle("themes:save", (_e, theme: unknown) => saveTheme(theme));
  ipcMain.handle("themes:import", () => importTheme());
  ipcMain.handle("plugins:install", () => installPlugin());
  ipcMain.handle("plugins:enable", (_e, root: string, enabled: boolean) =>
    enablePlugin(root, enabled),
  );
  onIndexProgress((p) => broadcast("index:progress", p));
  ipcMain.handle("index:progress", () => getIndexProgress());
  ipcMain.handle("search:query", (_e, q: string) => searchConversations(q));
  ipcMain.handle("search:session", (_e, id: string) => sessionMessages(id));
  ipcMain.handle("search:repos", (_e, q: string) => searchRepos(q));
  ipcMain.handle("search:github", (_e, q: string) => searchGithub(q));
  ipcMain.handle("repos:list", () => listRepos());
  onSessionsChanged(() => { const sessions = listSessions(); noteSessions(sessions); broadcast("sessions:changed", sessions); });
  ipcMain.handle("history:list", () => listHistory());
  ipcMain.handle("titles:get", (_e, key: string, text: string) => titleFor(key, text));
  ipcMain.on("history:focus", (_e, termId: string | null) => setFocus(termId));
  ipcMain.handle("history:forget", (_e, termId?: string) => forgetHistory(termId));
  ipcMain.handle("history:takeLastClosed", () => takeLastClosed(getSettings().activeWorkspace));
  ipcMain.on("history:reopened", (_e, termId: string) => markReopened(termId));
  ipcMain.handle("sessions:list", () => listSessions());
  // The Claude view: what each agent tab does, call by call (see activity.ts).
  onActivity((fresh) => broadcast("activity:changed", fresh));
  const agentTabs = () => {
    const groupNames = new Map(getSettings().groups.map((g) => [g.id, g.name]));
    const byTerm = new Map<string, { termId: string; title: string; status: string; group?: string }>();
    for (const s of listSessions()) {
      if (!s.term_id || byTerm.has(s.term_id) || s.status === "ended") continue;
      const group = termPlacement(s.term_id).group;
      byTerm.set(s.term_id, { termId: s.term_id, title: s.name || s.title || s.topic || "Agent", status: s.status, group: group ? groupNames.get(group) : undefined });
    }
    return [...byTerm.values()];
  };
  ipcMain.handle("activity:list", (_e, termId: string | null) => listActivity(termId ?? null));
  ipcMain.handle("activity:tree", () => activityTree(agentTabs()));
  ipcMain.handle("activity:readFile", (_e, file: string) => readActivityFile(String(file)));
  ipcMain.handle("managers:start", (_e, opts: { cwd?: string; prompt?: string; name?: string }) => startManager(opts ?? {}));
  ipcMain.handle("managers:list", () => listManagers());
  ipcMain.handle("window:popout", (_e, kind: string) => { if (kind === "claude") openPopout(kind); });
  // A pop-out has no tabs of its own: picking an agent there brings the main
  // window forward on that tab.
  ipcMain.on("window:focusTab", (_e, termId: string) => {
    const main = wins.get("main");
    if (!main) return;
    showWindow("main");
    main.webContents.send("term:focus", String(termId));
  });
  onTermExit((id) => { forgetTerm(id); forgetManager(id); });

  // "Claude needs you" (see alerts.ts): the banner hears of every change, the
  // taskbar flashes while anything is open, a notification goes out per alert.
  const notices = new Set<Notification>();
  configureAlerts({
    changed: (alerts) => broadcast("alerts:changed", alerts),
    flash: (on) => { for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && (!on || !win.isFocused())) win.flashFrame(on); },
    notify: (alert) => {
      if (!Notification.isSupported()) return;
      const notice = new Notification({ title: `${alert.urgent ? "‼ " : "! "}Claude needs you`, body: `${alert.who}: ${alert.question}`, urgency: alert.urgent ? "critical" : "normal" });
      notices.add(notice);
      notice.on("close", () => notices.delete(notice));
      notice.on("click", () => {
        notices.delete(notice);
        showWindow("main");
        wins.get("main")?.webContents.send("term:focus", alert.termId);
      });
      notice.show();
    },
  });
  ipcMain.handle("alerts:list", () => listAlerts());
  ipcMain.handle("alerts:answer", (_e, id: string, answer: string) => answerAlert(String(id), String(answer)));
  ipcMain.on("alerts:dismiss", (_e, id: string) => dismissAlert(String(id)));
  ipcMain.handle("telegram:connect", async (_e, token: string) => {
    const chat = await findChat(String(token).trim());
    if (!chat) return { ok: false as const, error: "No message found. Open your bot in Telegram, send it any message, then press Connect again." };
    await updateSettings({ telegram: { ...getSettings().telegram, botToken: String(token).trim(), chatId: chat.chatId } });
    await tellOnTelegram({ botToken: String(token).trim(), chatId: chat.chatId }, "Deck is connected. When Claude needs you, it asks here.");
    return { ok: true as const, name: chat.name };
  });
  ipcMain.handle("telegram:test", async () => {
    const { telegram } = getSettings();
    if (!telegram.botToken || !telegram.chatId) return { ok: false, error: "Connect a bot first" };
    try { await tellOnTelegram(telegram, "Test from Deck: this is where Claude reaches you."); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  ipcMain.handle("sharing:summary", () => sharingSummary());
  ipcMain.handle("sharing:current", async (_e, cwd?: string) =>
    setCurrentProject(cwd ? await repoRoot(cwd) : undefined));
  ipcMain.handle("sessions:remove", (_e, id: string) => removeSession(id));
  ipcMain.handle("sessions:pullRequests", (_e, id: string, fresh?: boolean) => {
    if (fresh) invalidateSessionPullRequests();
    return sessionPullRequests(id);
  });
  ipcMain.handle("files:list", (_e, root: string, directory?: string) =>
    listFiles(root, directory),
  );
  ipcMain.handle("files:read", (_e, root: string, file: string) =>
    readLocalFile(root, file),
  );
  ipcMain.handle(
    "files:save",
    (_e, root: string, file: string, contents: LocalFile) =>
      saveLocalFile(root, file, contents),
  );
  ipcMain.handle("project:runtime", (_e, cwd: string) => projectRuntime(cwd));
  ipcMain.handle("project:versions", (_e, cwd: string) => installedVersions(cwd));
  ipcMain.handle("git:branches", (_e, cwd: string) => gitBranches(cwd));
  ipcMain.handle("git:summary", (_e, cwd: string) => gitSummary(cwd));
  ipcMain.handle("git:changes", (_e, cwd: string) => workingChanges(cwd));
  ipcMain.handle("worktrees:at", (_e, cwd: string) => worktreeAt(cwd));
  ipcMain.handle("worktrees:list", () => listLinkedWorktrees());
  ipcMain.handle("worktrees:remove", async (_e, worktree: string, deleteBranch: boolean) => {
    const result = await removeWorktree(worktree, deleteBranch);
    if (result.removed) invalidateSweep();
    return result;
  });
  ipcMain.handle(
    "ask:send",
    (e, question: string, agent?: Agent, model?: string) =>
      askDeck(
        question,
        (event: AskEvent) => {
          if (!e.sender.isDestroyed()) e.sender.send("ask:event", event);
        },
        agent,
        model,
      ),
  );
  ipcMain.handle("ask:reset", () => resetAsk());
  ipcMain.handle(
    "review:send",
    (e, pr: ReviewPr, question: string, agent?: Agent) =>
      askReview(
        pr,
        question,
        (event: AskEvent) => {
          if (!e.sender.isDestroyed())
            e.sender.send("review:event", `${pr.repo}#${pr.number}`, event);
        },
        agent,
      ),
  );
  ipcMain.handle("review:reset", (_e, repo: string, number: number) =>
    resetReview(repo, number),
  );
  ipcMain.handle("review:drafts", (_e, repo: string, number: number) =>
    getDrafts(repo, number),
  );
  ipcMain.handle(
    "review:addDraft",
    (_e, repo: string, number: number, draft: DraftComment) =>
      addDrafts(repo, number, [draft]),
  );
  ipcMain.handle(
    "review:removeDraft",
    (_e, repo: string, number: number, id: number) =>
      removeDraft(repo, number, id),
  );
  ipcMain.handle("review:clearDrafts", (_e, repo: string, number: number) =>
    clearDrafts(repo, number),
  );
  onDraftsChanged((repo, number, drafts) =>
    broadcast("review:drafts", repo, number, drafts),
  );
  ipcMain.handle("canvas:get", (_e, termId: string) => getFrames(termId));
  ipcMain.handle("canvas:pin", (_e, termId: string, id: string, pinned: boolean) => pinFrame(termId, id, pinned) ?? getFrames(termId));
  ipcMain.handle("canvas:viewed", (_e, termId: string, id: string) => markViewed(termId, id) ?? getFrames(termId));
  ipcMain.handle("canvas:userItems", () => getUserItems());
  ipcMain.handle("canvas:clear", (_e, termId: string) => { clearBoard(termId); return clearFrames(termId); });
  ipcMain.handle("canvas:board", (_e, termId: string) => getBoard(termId));
  ipcMain.handle("canvas:tick", (_e, termId: string, id: string) => tickItem(termId, id) ?? getBoard(termId));
  ipcMain.handle("canvas:answer", (_e, termId: string, id: string, answer: string) => answerItem(termId, id, answer) ?? getBoard(termId));
  ipcMain.handle("canvas:dismiss", (_e, termId: string, id: string) => dismissItem(termId, id) ?? getBoard(termId));
  // A pasted screenshot is saved to a file the agent can open, and the agent
  // gets the path with the reply.
  ipcMain.handle("canvas:reply", (_e, termId: string, id: string, reply: { text?: string; image?: Uint8Array; ext?: string }) => {
    let file: string | undefined;
    if (reply.image?.byteLength) {
      const dir = path.join(app.getPath("userData"), "canvas-replies");
      fs.mkdirSync(dir, { recursive: true });
      const ext = /^(png|jpe?g|gif|webp)$/.test(reply.ext ?? "") ? reply.ext : "png";
      file = path.join(dir, `${id.replace(/[^\w.-]/g, "_")}-${Date.now()}.${ext}`);
      fs.writeFileSync(file, Buffer.from(reply.image));
    }
    return replyItem(termId, id, { text: reply.text, file }) ?? getBoard(termId);
  });
  onCanvasBoardChanged((termId, board) => broadcast("canvas:boardChanged", termId, board));
  onUserItemsChanged((items) => broadcast("canvas:userItemsChanged", items));
  ipcMain.handle("canvas:remove", (_e, termId: string, id: string) => removeFrame(termId, id));
  ipcMain.handle("canvas:toggleTask", (_e, termId: string, id: string, line: number) => {
    const frame = getFrames(termId).find((frame) => frame.id === id);
    return frame ? updateFrame(termId, id, toggleTask(frame.content, line)) ?? getFrames(termId) : getFrames(termId);
  });
  onCanvasChanged((termId, frames) => broadcast("canvas:changed", termId, frames));
  startAutoFix();
  startPrInbox();
  // Registrations for worktrees whose directory is long gone are pure noise
  // in every `worktree list`, so they go on startup.
  void pruneWorktrees();
  onPrInboxChanged((inbox) => broadcast("inbox:changed", inbox));
  ipcMain.handle("inbox:get", () => getPrInbox());
  ipcMain.handle("window:focus", (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || !win.isVisible()) return;
    win.focus();
    app.focus({ steal: true });
    win.webContents.focus();
  });
  ipcMain.handle("window:fullscreen", (e, on: boolean) =>
    BrowserWindow.fromWebContents(e.sender)?.setFullScreen(on),
  );
  ipcMain.handle(
    "window:isFullscreen",
    (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false,
  );
  ipcMain.handle("window:new", (e) => {
    // A new window keeps its own tabs, so it starts an empty set rather than a
    // second view of the tabs the window it was opened from already shows.
    createWindow("main", BrowserWindow.fromWebContents(e.sender) ?? undefined, `window-${++windowSetCount}`);
  });
  ipcMain.handle("inbox:refresh", () =>
    refreshPrInbox().catch(() => getPrInbox()),
  );
  registerCustomButtons();
  startPrWarmer();
  onPrsChanged((key, prs) => broadcast("prs:changed", key, prs));
  startBoardSync();
  onBoardChanged((b) => broadcast("board:changed", b));
  onBoardSyncError((message) => broadcast("board:error", message));
  ipcMain.handle("board:get", () => getBoardCache());
  ipcMain.handle("board:columns", () => fetchBoardColumns());
  ipcMain.handle("board:move", (_e, key: string, column: string) =>
    moveIssue(key, column),
  );
  ipcMain.handle("board:assignToMe", (_e, key: string) => assignIssueToMe(key));
  ipcMain.handle("gh:prsForIssue", (_e, key: string) =>
    prsForIssue(
      key,
      getBoardCache()?.issues.find((i) => i.key === key),
    ),
  );
  ipcMain.handle("gh:prDetail", (_e, repo: string, n: number) =>
    prDetail(repo, n),
  );
  ipcMain.handle(
    "gh:prStack",
    (_e, repo: string, head: string, base: string, n: number) =>
      prStack(repo, head, base, n),
  );
  ipcMain.handle("gh:prDiff", (_e, repo: string, n: number) => prDiff(repo, n));
  ipcMain.handle("gh:prComments", (_e, repo: string, n: number) =>
    prComments(repo, n),
  );
  ipcMain.handle("gh:prTimeline", (_e, repo: string, n: number) =>
    prTimeline(repo, n),
  );
  ipcMain.handle(
    "gh:review",
    (
      _e,
      repo: string,
      n: number,
      event: ReviewEvent,
      body: string,
      comments: DraftComment[],
    ) => submitPrReview(repo, n, event, body, comments),
  );
  ipcMain.handle(
    "gh:merge",
    async (
      _e,
      repo: string,
      n: number,
      method: MergeMethod,
      issueKey?: string,
    ) => {
      const result = await mergePr(repo, n, method);
      if (!result.ok || !issueKey) return result;
      try {
        await afterPrMerged(issueKey);
        return result;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error: `Merged, but moving ${issueKey} failed: ${reason}`,
        };
      }
    },
  );
  ipcMain.handle(
    "gh:setFileViewed",
    (_e, prId: string, path: string, viewed: boolean) =>
      setPrFileViewed(prId, path, viewed),
  );
  ipcMain.handle(
    "gh:autoMerge",
    (_e, repo: string, n: number, method: MergeMethod) =>
      enableAutoMerge(repo, n, method),
  );
  ipcMain.handle("gh:replyToThread", (_e, threadId: string, body: string) =>
    replyToThread(threadId, body),
  );
  ipcMain.handle(
    "gh:setThreadResolved",
    (_e, threadId: string, resolved: boolean) =>
      setThreadResolved(threadId, resolved),
  );
  ipcMain.handle("gh:addComment", (_e, repo: string, n: number, body: string) =>
    addPrComment(repo, n, body),
  );
  ipcMain.handle(
    "gh:fileContent",
    (_e, repo: string, ref: string, path: string) =>
      fileContent(repo, ref, path),
  );
  ipcMain.handle("board:sync", () => syncBoard().catch(() => getBoardCache()));
  // An existing install predates events added since; appending is a no-op
  // when nothing is missing, and consent was given by the original install.
  // A refresh that fails must not stop the handlers below from registering:
  // that leaves deck up without its settings.
  for (const agent of ["claude", "codex"] as const) {
    try {
      if (hooksInstalled(agent)) installHooks(agent);
    } catch (err) {
      logFatal(`refreshing ${agent} hooks`, err);
    }
  }
  ipcMain.handle("hooks:installed", (_e, agent: Agent = "claude") =>
    hooksInstalled(agent),
  );
  ipcMain.handle("hooks:install", (_e, agent: Agent = "claude") =>
    installHooks(agent),
  );
  // Empty when the accelerator is disabled or another app already owns it.
  ipcMain.handle("hotkey:registered", () => registeredHotkey ?? "");
  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:update", (_e, patch: Partial<DeckSettings>) => {
    const next = updateSettings(patch);
    broadcast("settings:changed", next);
    if ("theme" in patch) writeActiveTheme(next.theme);
    // A workspace switch shows the new workspace's last board and inbox at
    // once, then fetches fresh ones.
    if ("activeWorkspace" in patch || "workspaces" in patch) {
      broadcast("board:changed", getBoardCache());
      broadcast("inbox:changed", getPrInbox());
      void syncBoard().catch(() => {});
      void refreshPrInbox().catch(() => {});
    }
    if ("summonHotkey" in patch || "summonHotkeyEnabled" in patch)
      applyHotkey();
    if ("summonHeightRatio" in patch) quakeHeightRatio = undefined;
    if ("hideFromDock" in patch) applyDockVisibility();
    if ("keybinds" in patch) installAppMenu();
    return next;
  });

  installAppMenu();
  // Bounded: a previous deck still letting go of the port can hold the round
  // for a few seconds, and the window should not wait on it.
  await Promise.race([serverReady, new Promise((resolve) => setTimeout(resolve, 3_000))]);
  createWindow("main");
  createTray();
  applyHotkey();
  applyDockVisibility();

  app.on("activate", () => showWindow(roleFor("manual")));
});

// deck lives in the tray; closing the window must not quit the app.
app.on("window-all-closed", () => {});

app.on("will-quit", () => {
  // An instance that aborts before ready (e.g. a dev restart race) must not
  // touch globalShortcut — Electron throws pre-ready.
  if (app.isReady()) globalShortcut.unregisterAll();
  stopServer();
  stopPrInbox();
  stopExtensions();
  stopPtyHost();
});
