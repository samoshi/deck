# Handover: mission control (Windows → Mac)

This branch (`feat/mission-control`, merged into `main` on 2026-12-10) was
built and tested on **Windows 11, with agents running in WSL (Arch)**. It
also carries the Mac's orchestrator and canvas-board work (merge `a9acbef`)
and `main` as of `c3a73ef`. This page is for the Claude porting it back to the
Mac. Below, **verified** means run and seen on Windows. **Unverified** means
written for both platforms but never run on a Mac.

## What is new

| Area | What it does | Where |
|------|--------------|-------|
| Work modes | Titlebar switch **Sam / Split / Claude**: your terminals, side by side, or the Claude view in the middle with the terminal in a drawer | `renderer/src/chrome/WorkMode.tsx`, `WorkArea.tsx` |
| Claude view | Live tool calls from hooks (now including `PreToolUse`), diffs, files, agents and subagents, todos; pop-out window | `main/activity.ts`, `shared/activity.ts`, `renderer/src/watch/*`, `chrome/Popout.tsx` |
| Managers | Several manager tabs, each with deck's MCP at its own address `/api/mcp/term/<tab>`; workers land in the manager's group, layer and workspace | `main/managers.ts`, `main/orchestrator.ts`, `renderer/src/agents/ManagerDock.tsx` |
| Claude needs you | `ask_user` / `wait_for_answer` MCP tools: a decision on the board, raised as a banner with answer buttons, a `(!)` title, a flashing taskbar, an OS notification, and Telegram (optional) | `main/alerts.ts`, `main/telegram.ts`, `chrome/NeedsYou.tsx`, `chrome/TelegramSettings.tsx` |
| Safety gate | Forced `close_session` or `send_to_session` into a busy session is refused without an answered `ask_user` id as `approval` (only for callers with a tab; the Ask deck chat is exempt) | `orchestrator.ts` (`requireApproval`) |
| Model choice | `start_agent` takes `model` → `claude --model <x>` | `orchestrator.ts`, `shared/agents.ts` |
| Roles survive restarts | Manager roles, groups and worker links are saved in kv `managers`. A tab calling its own MCP address is adopted as a manager. A resumed conversation that was a manager (saved, or its transcript has a `mcp__deck__start_agent` call) comes back with the manager flags | `managers.ts`, `pty.ts` (`createTerm`), `server.ts` |
| Canvas list per team | The user's tasks and decisions on the canvas show only the front tab's team: its manager, the workers it started, and tabs in its group. Tabs with no manager share one list. Other teams fold into "N more from other teams" | `renderer/src/lib/teams.ts`, `terminal/TerminalView.tsx`, `terminal/CanvasPanel.tsx` |
| Buttons | Sidebar buttons can run in a tab; presets for AWS SSO, GCP and Azure login | `chrome/customButtons.ts`, `GeneralSettings.tsx` |
| Skill | `deck-canvas` skill gained "What deck already shows" and "When you are a manager" (`ask_user`, approval, models) | `main/deckCanvasSkill.md` |
| Post-mortem | The first manager incident and what changed | `docs/postmortems/2026-12-09-manager-killed-workers.md` |
| Resume by hand | `scripts/resume-manager.sh <session-id>`, run inside a deck tab, resumes a manager with deck's tools | `scripts/resume-manager.sh`, `scripts/manager-prompt.py` |

User docs for modes, the Claude view and managers: `docs/claude-view.md`.

## Running it

### Windows (how this was built)

- Deck runs natively on Windows; terminals and agents run in WSL. `node_modules`
  is a **Windows** install. From WSL, run builds through PowerShell.
- Install the app, from **cmd** (not from inside a Deck tab you want to keep):
  `cd /d E:\Main\Programming\deck && npm run install:app:win`.
  **The install force-closes Deck and every terminal in it**, then reopens
  Deck. Deck then resumes each remembered Claude tab.
- Unit tests, from WSL: `node scripts/test.mjs`, which runs vitest under Electron's Node.
- Typecheck, from WSL: `npx tsc --noEmit -p tsconfig.node.json && npx tsc --noEmit -p tsconfig.web.json`.
- UI tests: `powershell.exe -Command "cd E:\…\deck; npm run test:ui"`.
- Closing the cmd window that launched Deck closes Deck's window, but the
  pty host and its terminals keep running.

### Mac

Nothing Mac-specific was changed on purpose. The usual commands should hold:
`npm install`, `npm run dev`, `npm test`, `npm run typecheck`,
`npm run test:ui`, `npm run install:app`.

## Mac porting checklist

Verify these in order, roughly most likely to need work first:

1. **Taskbar flash.** `alerts.ts` calls `BrowserWindow.flashFrame`, which
   does nothing on macOS. Add `app.dock.bounce("critical")` for an
   alert, and `app.dock.cancelBounce(id)` when the last alert clears. The hook
   is `configureAlerts({ flash })` in `main/index.ts`.
2. **Notifications.** `Notification` with `urgency` is Linux-only. On Mac it is
   ignored, so check that a notification shows and that clicking it focuses the tab.
3. **`hooksInstall.ts` path changes.** For WSL, `tildePath` now uses
   `homeDir()` with forward slashes and prefixes `sh ` when commands run via
   WSL, and CRLF is stripped from the canvas CLI. On a Mac, check that the
   installed hooks and `~/.claude/skills/deck-canvas` look as before. Run
   **Settings → reinstall hooks** and diff `~/.claude/settings.json`.
4. **`pty.ts`.** The agent update step before launch runs when
   `!isWindows || viaWsl`, which still includes the Mac. `keepShell` follows
   `!closeOnExit`, and `killTerm` records `closedByUser`. Check that a worker
   tab closes when its agent exits, and that a normal tab drops to a shell.
5. **`install-app.mjs` (Mac) vs restarts.** The Windows installer kills the
   pty host, so terminals end and are resumed. Check what the Mac installer
   does to the pty host. Either way, managers should come back as managers:
   open the **Managers** dock after a restart and confirm.
6. **UI smoke.** `tests/ui/smoke.cjs` changes:
   - clicks now match a label without its shortcut part (Windows labels say
     `Ctrl+…` where the Mac says `⌘…`);
   - the chord block is gated to darwin;
   - `screenshot()` calls `invalidate()` first;
   - `tests/ui/claude-view.cjs` checks modes, split, managers, the
     needs-you band and the pop-out.

   On Windows the run stops at a later ⌘K step that is Mac-only; on a Mac it
   should run to the end. Hidden-window `capturePage` returned stale frames
   on Windows, so the band check asserts on the DOM, not on the picture.
7. **Fonts.** The managers dock had inherited the terminal's mono font, so it
   now sets `font-sans`. Look for other panels that inherit mono.
8. **`resume-manager.sh`** needs `bash`, `python3` and `claude` on PATH, all
   normally present on a Mac.

## Telegram (optional, any OS)

**Settings → General → "Claude needs you, on your phone"**:
1. Create a bot with @BotFather.
2. Send the bot any message.
3. Paste the token and press **Connect**.

Deck finds the chat, stores token and chat id in settings, and long-polls
only while a question is open. It accepts taps only from that chat. One
option also sends permission prompts, at most once per tab every 5 minutes.
**Unverified with a real bot**; the tests use a fake one.

## Data and state

- kv `managers`: `{ groups: {term → group}, parents: {worker → manager}, sessions: {session → group} }`. It is pruned at startup to live terms. The `sessions` entries are what survive a full restart.
- Activity (the Claude view) is in memory only: 600 events per tab, 3000 in total. It is lost when Deck restarts, by design.
- Alerts are in memory. A question also exists as a `decision` item on the
  asking tab's board, so an answer survives a restart and stays readable there.

## Verification on Windows (2026-12-10, after merging `main`)

- Typecheck: clean.
- Unit tests: 405 passed, 15 skipped (56 files). New suites:
  `alerts`, `telegram`, `managers`, plus the incident replay in `orchestrator`.
- UI: the Claude view run passes, including `needs-you`.
- The install ran. **Not yet confirmed by Sam after the restart**: that
  Unasked came back as a manager, and that the banner and the new worker
  placement behave in daily use.

## Known gaps and open decisions

- **Worker links after a full restart.** Worker → manager links are keyed
  by terminal id, so after a full restart (new terminal ids) resumed workers
  no longer hang under their manager in the Agents view. Their group and
  layer still put them beside it. A fix would key the links by session id,
  as the manager roles now are.
- **Embedded browser.** Not built. It conflicts with the rule that links
  open in the system browser. A decision is needed: a `<webview>` tab for
  testing sites, or Chrome control via an MCP.
- **Obsidian.** Not built. It needs a vault path. Idea: pop-outs and canvas
  tabs saved as notes.
- **`ask_user` from Ask deck.** Refused on purpose: that chat has no tab
  and asks in its reply.
- The model regex accepts `[\w.[\]-]{2,60}`, so aliases and ids like
  `claude-opus-5-5[1m]`.
