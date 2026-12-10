<p align="center">
  <img src="resources/icon.png" width="96" alt="Deck icon">
</p>

<h1 align="center">Deck</h1>

<p align="center">
  <strong>An AI-native software delivery workflow, wrapped around the tracker you already use.</strong><br>
  Jira, Linear or GitHub Projects beside Claude Code, Codex and GitHub, on one Kanban board. Pick a card, code it with an agent, review the PR, ship it. One screen.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Electron" src="https://img.shields.io/badge/Electron-37-47848F?logo=electron&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="Status" src="https://img.shields.io/badge/status-early%20preview-orange">
</p>

<p align="center">
  <img src="docs/media/deck.gif" width="900" alt="Deck tour: summon the panel with ⌥ Space, Claude Code and Codex sessions, the issue board, the pull request review queue">
</p>

<p align="center"><sub>Screens show fixture data only. Source in <a href="docs/media/motion">docs/media/motion</a>, rendered with <code>npm run demo:gif</code>.</sub></p>

---

## Why Deck

Most engineering teams run their delivery from an issue tracker, whether that is Jira, Linear or GitHub Projects. Coding agents have made the writing part fast, but the loop around it is still slow: find the ticket in the tracker, open a terminal for Claude Code or Codex, switch to GitHub to review, go back to the tracker to move the card. Every hop costs the thread you were holding, and none of these tools know about each other.

Deck's answer is a Kanban board that is also your terminal, your review queue and your orchestrator:

- **Bring your own tracker.** Jira, Linear or a GitHub Project, picked in Settings. Each one is an adapter behind the same board, so every feature below works the same whichever you connect.
- **Start from the card.** Every issue on the board can launch a Claude Code or Codex session bound to that ticket, in the right repository. The agent's live status shows on the card.
- **Move the card, move the ticket.** Drag between columns and Deck fires the matching transition in your tracker. The board syncs in the background, so a slow tracker stays out of your way.
- **Review where you code.** Pull requests waiting on you arrive as a queue with the diff, checks and linked ticket. Approve and the next one loads.
- **Orchestrate the whole loop.** Ask Deck what needs attention and it can start agents, put one on a broken PR, or file the next issue. Every answer sees your sessions, your PR inbox and your board.
- **Search everything you ever asked.** One palette over live sessions and the full chat history of Claude Code and Codex, so the answer from last week is a ⌘K away.

Summon it with **⌥ Space**. Code, review and orchestrate without leaving the screen.

## Features

### Terminal

- **Agent sessions**: launch or resume Claude Code and Codex, see live status in the sidebar, and search your local conversation history across both.
- **Vertical tabs** with search, rename, attention filters, Git status and keyboard navigation. A single "Continue your last session" suggestion appears for activity within the last 15 minutes; older sessions stay searchable.
- **Session sweep** (experimental, on under Settings → Experiments): a broom in the sidebar lists the pull requests each agent session opened, checks whether they merged, and closes the sessions that are idle with everything merged and nothing uncommitted.
- **Canvas**: a panel beside the terminal where Claude shows its work while it plans and answers: a status tab with what it is working on and the next steps, mermaid charts, SVG, HTML pages, Markdown answers and todo lists you can tick, code. Every title is a tab and a reposted title replaces its tab, so nothing piles up. The `deck-canvas` skill (installed with the live-status hooks) posts to Deck, the panel opens on the first post, and <kbd>⌘⇧E</kbd> toggles it. A link clicked in a canvas page or the terminal (plain or OSC 8) opens in your default browser, not in Deck.
- **Splits and panes**: resizable nested splits, find in terminal, export, multiline input, and a local file explorer with text editing and Markdown preview.
- **Zen and Presentation** on every page, WebStorm style. Both go fullscreen and hide the chrome; Presentation also enlarges the terminal font and zooms the other pages by the same ratio.

### Board <kbd>⌘⌥2</kbd>

Your board as a Kanban view inside Deck, mirroring Jira, Linear or a GitHub Project. Cards carry the agents that have touched them; opening a card shows the issue, its sessions and its pull requests, and starts a new Claude Code or Codex session on it. Dragging a card to another column fires the matching transition in the tracker, optimistically, with the sync catching up in the background.

### Agent page <kbd>⌘⌥3</kbd>

Deck's orchestrator, front and centre. Every question gets the live sessions, your PR inbox and the synced board as context. Through Deck's own MCP tools it can:

- start Claude or Codex agents in Deck terminals, answer or steer running ones, and read their transcripts
- put an agent on a broken PR
- search the tracker's backlog and create issues, only after you agree

The rail lists what needs you and every live session. The sidebar badge counts it. Make it the start page from its header or **Settings → General**.

### Reviews page <kbd>⌘⌥4</kbd>

Every pull request waiting on your review, one at a time like a mail client. Each shows the linked issue, the overview, the diff and a pinned agent helper (<kbd>a</kbd>). Approve or request changes and the queue moves on to the next; the PR itself stays until it is merged, since an approval is not always the last of it. <kbd>n</kbd> / <kbd>p</kbd> step through without leaving. Review threads collapse to one line like GitHub's, and resolved or outdated threads start collapsed.

The queue is fed either by GitHub's review requests or by a column of your board — every card sitting in it puts its open PRs in front of you, whether or not GitHub asked. Pick which in **Settings → General → Board**.

### Mission control

A **Sam / Split / Claude** switch decides who the middle of the window is for: your terminals, both side by side, or a live **Claude view** of what the agents are doing (tool calls, diffs, files, agents and subagents, todos), with the CLI in a drawer or a pop-out window. **Managers** are Claude tabs with deck's tools; each runs its own group of workers. When an agent needs you, **Claude needs you** shows as a banner with answer buttons and an OS notification, and, if you connect a bot, as a Telegram message. Deck refuses to let a manager throw away a busy worker's work without your answer. See [docs/claude-view.md](docs/claude-view.md); porting notes are in [docs/HANDOVER.md](docs/HANDOVER.md).

### Workspaces

One per client or company. Each workspace has its own tracker connection, GitHub owner, reviews-queue source and folders, and its own terminal tabs and agent sessions (right-click a tab to rename it or move it to another workspace); the board, the review queue, the PR inbox and the sidebar follow whichever is active. Switch from the titlebar, <kbd>⌘⇧]</kbd> / <kbd>⌘⇧[</kbd>, ⌘K (`Workspace: …`) or **Settings → Workspaces**. Everything about Deck itself (theme, hotkey, agents, auto-fix) is shared and lives in **Settings → General**.

### Layers and groups

Inside one workspace, a **layer** is an exclusive set of tabs: `Current work`, `Personal`, `AI tools`. Switching a layer shows its tabs and hides the rest, so the sidebar stays the length of what you are doing rather than the length of the day. Layers live in the strip under the sidebar search; click to switch, <kbd>⌘⌥⇧↑</kbd> / <kbd>⌘⌥⇧↓</kbd> to step, ⌘K (`Layer: …`) to jump. Double-click a pill to rename it, right-click for a colour, drag a tab onto one to move it there.

Within a layer, a **group** is a named run of tabs that folds into a single header carrying its count. Drop one tab on the left part of another to group the pair (or hold <kbd>⌥</kbd> anywhere on the row); drop on the right part and it reorders, above or below the row by which half it lands on. Splitting makes a group too: see below. Groups take a colour as they are made, drawn as a rail down their tabs and a tint behind the header. Click the header to collapse. Collapsing hides the rows, never the terminals; they keep running, <kbd>⌘1</kbd>–<kbd>⌘9</kbd> still reaches them, and a collapsed group shows a badge when an agent inside it wants something.

Layers and groups belong to their workspace, so each client gets its own set, and a tab moved to another workspace arrives in that workspace's first layer.

Both survive a full quit. Deck writes down what each layer held, and on the next start the layer you were last in comes back running while every other layer's tabs wait **paused**: a dashed row carrying its name, folder, branch and agent session, with a Resume button under the cursor and a `Resume all` above the layer. Resuming starts the terminal in the same folder and picks the agent session back up where it was, so nothing runs, and nothing is spent, until you ask for it. A Claude tab Deck started knows its conversation from the first moment, because Deck gives it the id (`--session-id`), so it comes back to the same conversation even without the live-status hooks; a `claude` typed into a shell tab, or a conversation switched with `/clear` or `/resume`, is known only through the hooks. **Settings → General → On start, bring tabs back** switches this to every layer running, everything paused, or off.

### Auto-fix

Opt-in, off by default. Once enabled in **Settings → General**, Deck starts a fix agent in the repo's local checkout when CI fails or a PR of yours gets merge conflicts, once per push. The agent stops with the diff and waits for your approval before pushing unless you let it push unattended.

### Themes and plugins

Five built-in themes, live custom JSON themes, and local plugins that contribute themes, commands, agent prompts and Markdown panels. A theme dresses the terminal as well as the app: the ANSI colours are read off the same palette the UI uses, so switching theme recolours everything at once rather than leaving the terminal on a palette of its own. Naming a colour under `terminal` in a custom theme overrides what the palette would give. See the [extension guide](docs/extensions.md) and the [starter plugin](examples/plugins/workspace-kit).

## Install

Download the latest `.dmg` for your Mac (Apple Silicon or Intel) from the [releases page](https://github.com/fishuke/deck/releases) and drag Deck into Applications.

The builds are not notarized with Apple yet, so macOS will refuse to open the app the first time. Clear the quarantine flag once:

```sh
xattr -cr /Applications/Deck.app
```

**Windows.** Download `Deck-<version>-win-x64-setup.exe` from the same page and run it. The installer is not code-signed yet, so SmartScreen asks first: **More info → Run anyway**. Terminals run PowerShell (7 when installed, else Windows PowerShell). Shortcuts follow Windows Terminal: <kbd>Ctrl+Shift</kbd> where the Mac uses <kbd>⌘</kbd>, so <kbd>Ctrl+T</kbd> and <kbd>Ctrl+D</kbd> still reach the shell, except <kbd>Ctrl+W</kbd>, which closes the tab; <kbd>Ctrl+C</kbd> copies a selection and <kbd>Ctrl+V</kbd> pastes. Live status hooks and the canvas and review skills run `bash` and `curl`, which [Git for Windows](https://gitforwindows.org) provides. Closing the window only hides it; right-click the tray icon and pick **Quit Deck** to quit, which ends Deck's terminals (they come back paused on the next start). Not on Windows yet: telling a running program from the prompt (the context bar always assumes a prompt), hiding from the taskbar, and **Rebuild and Reload** from a live source.

**First run.** Deck opens on a short setup for the thing it is built around: the summon hotkey. Pick the keystroke, choose whether it drops down as a quake panel over the top of the screen, and press it once to see it work. Skipping is fine, and **Settings → General → run setup again** brings it back.

## Run from source

```sh
git clone https://github.com/fishuke/deck.git
cd deck
npm install
npm run dev
```

**Requirements.** Node 22 or newer. On Windows, also the Visual Studio C++ build tools, for the native modules; `npm run dist:win` builds the installer.

Install and authenticate [`claude`](https://docs.anthropic.com/en/docs/claude-code) and/or [`codex`](https://github.com/openai/codex) separately. Pick the default agent in **Settings → General**; new-session menus and PR review screens let you choose either.

**Live status hooks.** Use the sidebar's live-status controls to install hooks for each provider. For Codex, trust Deck's installed hooks in Codex's `/hooks` interface. Deck preserves existing hooks and does not bypass agent permissions. The hook server accepts local connections only.

**The local server.** Hooks, the canvas, review and the agent tools reach Deck over `127.0.0.1`. Deck first tries the port its last run had, then 47800 (37800 on Windows), two ports 10000 and 20000 below that, and finally any free port, and hands each terminal the port it got as `DECK_PORT`. On Windows the fallback matters: WSL's mirrored networking reserves a block of 4096 Windows ports for Linux, picked anew each time WSL starts, and Windows cannot listen inside it (compare `sysctl net.ipv4.ip_local_port_range` in WSL). While Deck cannot listen anywhere it keeps retrying and the titlebar shows **Server down** (click to retry now). `deck-main.log` in Deck's data folder records each bind failure, `server.json` beside it the port in use, and `GET /api/health` says which Deck answers.

**History.** Indexed from `~/.claude/projects`, plus `$CODEX_HOME/sessions` and `archived_sessions` (default `~/.codex`). Codex subagent transcripts and internal environment messages are excluded from results.

**GitHub and the board.** Pull request tools use the `gh` CLI. The board mirrors Jira, Linear or a GitHub Project (pick one in Settings) and syncs in the background once configured. Each tracker is an adapter behind the same board interface (`src/main/board/`).

## Shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>⌥ Space</kbd> | Summon or hide Deck |
| <kbd>⌘K</kbd> | Search sessions, history, commands, settings, themes and repositories |
| <kbd>⌘N</kbd> / <kbd>⌘W</kbd> | New / close terminal. A new tab opens in the focused tab's layer and group |
| <kbd>⌘⇧T</kbd> | Reopen the last closed tab |
| <kbd>⌘T</kbd> | New tab running the default agent |
| <kbd>⌘⇧N</kbd> | New window |
| <kbd>⌘1</kbd>–<kbd>⌘9</kbd> | Switch terminal |
| <kbd>⌘B</kbd> | Toggle sidebar |
| <kbd>⌘⌥1</kbd> <kbd>⌘⌥2</kbd> <kbd>⌘⌥3</kbd> <kbd>⌘⌥4</kbd> | Terminal / Board / Agent / Reviews |
| <kbd>⌘⇧[</kbd> / <kbd>⌘⇧]</kbd> | Previous / next workspace |
| <kbd>⌘⌥⇧↑</kbd> / <kbd>⌘⌥⇧↓</kbd> | Previous / next layer |
| <kbd>⌘⇧↑</kbd> <kbd>⌘⇧↓</kbd> <kbd>⌘⇧←</kbd> <kbd>⌘⇧→</kbd> | Split that way, into a shell |
| <kbd>⌘⌥↑</kbd> <kbd>⌘⌥↓</kbd> <kbd>⌘⌥←</kbd> <kbd>⌘⌥→</kbd> | Split that way, running the default agent |
| <kbd>⌃⌘↑</kbd> <kbd>⌃⌘↓</kbd> <kbd>⌃⌘←</kbd> <kbd>⌃⌘→</kbd> | Focus the pane that way |
| <kbd>⌘Z</kbd> | Zoom the focused pane |
| <kbd>⌘F</kbd> | Find in terminal |
| <kbd>⌥←</kbd> / <kbd>⌥→</kbd> | Move by word at the prompt |
| <kbd>⌘←</kbd> / <kbd>⌘→</kbd> | Start / end of line |
| <kbd>⌘⌫</kbd> | Clear the whole line |
| <kbd>⌘C</kbd> | Cancel, as ⌃C does. Selecting text copies it, so ⌘C never has to |
| <kbd>⌘J</kbd> | Toggle multiline input |
| <kbd>⌘⇧Enter</kbd> | Toggle Zen view |
| <kbd>⌘⇧P</kbd> | Toggle Presentation view |
| <kbd>Esc</kbd> | Exit Zen / Presentation from the terminal |

A split opens a **sibling tab**, not a pane buried inside the row you split from. Both show in the sidebar, grouped together under a header named after the tab you split, so a split is something you can name, collapse, colour and drag like any other group. Split again from inside that group and the new pair gets a subgroup one level deeper; nesting stops there, so a third split joins the subgroup it was made from rather than being refused.

Selecting terminal text copies it as soon as you let go, so there is no copy keystroke to reach for and <kbd>⌘C</kbd> is free to interrupt the running program the way <kbd>⌃C</kbd> does. <kbd>⌘⌫</kbd> clears the whole line.

Splits follow WezTerm: ⌘⇧ and an arrow opens a shell that way, ⌘⌥ and an arrow opens the default agent, ⌃⌘ and an arrow moves focus, and ⌘Z zooms the focused pane and back. Drag pane dividers to resize; arrow keys resize a focused divider and double-click resets it. Every pane but the focused one is dimmed. Presentation controls adjust text size and switch sessions, and exiting restores your split layout.

A split can also be made from terminals you already have: drag a tab out of the sidebar and drop it on the edge of a pane, and it moves into the split on that side rather than opening another terminal. The tab's own menu offers the same thing beside the current tab. Layouts belong to the workspace and are kept with the rest of its settings, so a split survives a layer switch, a workspace switch, a second window and a restart; a pane whose tab came back paused offers to resume it in place.

## Development

```sh
npm run typecheck   # both tsconfig projects
npm test            # unit tests on Electron's Node runtime
npm run test:ui     # Electron smoke test with fixture sessions, screenshots in artifacts/ui
npm run test:pty    # native PTY input/output, replay, metadata and termination
npm run demo:gif    # render docs/media/deck.gif and deck.mp4 from docs/media/motion (needs ffmpeg)
npm run install:app # build and install /Applications/Deck.app from this checkout
```

**Using Deck while working on it.** `npm run dev` runs as its own channel, **Deck Dev**: separate name, dock tile, database, settings and PTY socket, and its server starts from port 47801 (37801 on Windows) instead of 47800. So the Deck you use all day can stay open while dev restarts on every save. Its settings start from the defaults, so give it its own summon hotkey. Agent hooks are installed once globally and carry the port of the terminal they run in, so each channel sees its own sessions.

**Reloading the installed Deck from a checkout** (macOS). Set **Settings → General → Live source** to a deck checkout and press <kbd>⌘⇧R</kbd> (also under the Deck menu). Deck runs that checkout's typecheck, tests and build, and only when all of them pass does it run a copy of the result: a UI-only change reloads the windows in place, anything else restarts Deck without stopping the terminal host, so running terminals and agents carry on. Before such a restart the database is backed up to `live/backups` in Deck's data folder (the newest five are kept). A copy that has not reported ready within 45 seconds of starting (20 for a UI-only reload) is replaced by the last one that did, or by the installed code, and Deck says which build it left. **Deck → Use Installed Deck** goes back by hand; creating a file named `off` in the `live` folder of Deck's data folder makes Deck ignore live builds even when it cannot start. Only the menu item triggers a reload, so an agent building and testing deck in a terminal never changes the Deck it runs in. The checkout must be on the same Electron version as the installed app, since its native modules are compiled for it.

Tests use Electron's Node runtime to match the native SQLite ABI. The UI smoke test opens an isolated window with fixture sessions and never launches paid agents or touches your real sessions. Run it in a desktop environment.

Stack: Electron, React, Tailwind, xterm.js, SQLite, Hono.

## Roadmap

Deck is evolving toward an everyday terminal replacement. It implements the local terminal UI and agent workflows above. It does not include cloud collaboration or compatibility with other terminals' extension formats.

## Contributing

Issues and pull requests are welcome. Keep changes small and focused, run the checks in [Development](#development), and add a test alongside any new behaviour. Extension authors should start with the [extension guide](docs/extensions.md).

## License

[MIT](LICENSE)
