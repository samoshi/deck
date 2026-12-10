# Work modes, the Claude view and managers

## Work modes

The switch in the titlebar says who the middle of the window is for:

- **Sam**: your terminals and the canvas, as before.
- **Split**: terminals on the left, the Claude view on the right. Drag the bar between them.
- **Claude**: the Claude view fills the middle; the focused terminal sits in a drawer below it. Fold the drawer from its bar, drag its top edge to resize.

Switching never restarts a terminal. The mode, split and drawer size are remembered.

## The Claude view

Built from Claude Code's hooks (deck now installs `PreToolUse` as well as `PostToolUse`), kept in memory while deck runs:

- **Live**: every tool call as it happens (a spinner while it runs, red when it failed), your prompts, turn ends, and subagents with their own calls nested under them. Beside it, the call in focus: the diff of an edit, a command with its output, a file it read, the todo list.
- **Code**: the latest edit, or any earlier one, as a diff.
- **Files**: every file the agent touched, with reads and edits; open one to see it.
- **Agents**: managers, their workers, and each one's subagents, with what each is doing now.
- **Todos**: the latest todo list per tab.

It follows the focused tab; untick Follow to pick a tab or watch all of them. The pop-out button opens it in a window of its own, for a second screen; picking an agent there brings deck forward on that tab. The view only reads files an agent touched.

## Managers

The bottom-right button lists your managers. A manager is a Claude tab started with deck's tools at an address of its own (`/api/mcp/term/<tab>`), so every worker it starts with `start_agent` lands in its group and hangs under it in the Agents view and the dock. Start as many as you like, one per stream of work: **New**, give it a name, a folder and a brief. The old "Ask deck" assistant is the dock's second tab.

## Claude needs you

A manager asks you with `ask_user`: the question lands on its board as a decision, and a band across the top of deck shows it with the answers as buttons, while the taskbar flashes and a desktop notification goes out. Answer there, on the board, or on your phone if you connected a Telegram bot (**Settings → General**). Deck will not let a manager close or force-type into a busy worker until you have answered such a question; see `docs/postmortems/2026-12-09-manager-killed-workers.md` for why.

## Buttons

Settings, General, Sidebar buttons: add your own, or one of the presets (AWS SSO, GCP login, Azure login). Tick **In a tab** for a command you want to watch, such as a login that prints a code or waits on the browser; the rest run hidden.
