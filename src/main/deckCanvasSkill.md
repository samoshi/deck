---
name: deck-canvas
description: Keep the Deck canvas board next to the terminal current while you work with the user. Use at the start of any piece of work and whenever it moves: post what you are doing now, your plan, findings, decisions you need from the user, and the concrete tasks you hand them (a command to run, text to paste, a link to open, a screenshot to send back), then wait for their ticks instead of polling. Also attaches drawings (mermaid, svg, html, markdown, code, a link) as tabs. Only works inside a deck terminal ($DECK_TERM_ID set).
---

A Canvas panel sits next to this terminal. It shows one board for the work
you do together, in two layers:

- **Your layer** (you drive): what you do now, the plan, findings, and what
  you wait on.
- **The user's layer** (their hands): the tasks you hand them, each one
  exact action, and the decisions you need from them. They tick tasks off in
  the panel while they talk to you, and you react to the ticks.

Everything goes through one command, `__CLI__`. Run it with no arguments
for the full list. Skip all of this silently if `$DECK_TERM_ID` is empty.

## Post the board

Write the whole board as text and post it with `__CLI__ set FILE`. Post it
again whenever the plan moves. Items merge by id: the user's ticks, answers
and replies survive every repost, and items you leave out are dropped from
view. Keep ids stable (short words like `t1`, `build`).

```
# Fix the login redirect
now: Reading the auth middleware
waiting: your screenshot on t2
task t1: Rebuild the app
  t1a run: npm run build
  t1b: Restart Deck
task t2: Open the [deploy job](https://jenkins.example/job/deploy) and press Build with Parameters
  reply: screenshot
  see: d1
decision d1: Deploy to acc now or after review? | now | after review
step read done: Read the middleware
step fix doing: Patch the redirect check
step test: Add a regression test
finding f1: The redirect drops the query string, see `auth.ts:88`
```

Line by line:
- `# title`, `now: text`, `waiting: text`: one line each. A full post clears
  `now` and `waiting` unless you give them.
- `task ID: text` is for the user. `step ID [open|doing|done|blocked]: text`
  is your plan. `decision ID: question | option | option` asks them to pick
  (put your recommendation first). `finding ID: text` is a fact you found.
- An indented line under an item is a sub-step (`ID: text`), or the item's
  exact action: `run: command`, `paste: text`, `open: url or place`. The
  panel shows the action with a copy button or as a link.
- `reply: screenshot` or `reply: text` under a task gives the user a paste
  box. You get the reply with the tick: a file path for a screenshot (read
  it), or the text.
- `see: ID, Attachment title` links an item to a related item or tab.
- Any text can carry links: `[label](https://...)`. Give a link wherever the
  user has to go somewhere (a build, a PR, a ticket, a dashboard, a file).

Write for someone acting, not reading: one short line per item, the exact
command, text or place in its action line, no explanations, no paragraphs.
An item line over 140 characters is refused; the action line (`run:`,
`paste:`, `open:`) has no such limit, so put long text there. Number
nothing yourself; the panel numbers tasks and letters sub-steps.

The user's tasks and decisions sit on one list shared by every Deck tab,
grouped by the tab that owns them, so other agents' items are there too.
Yours stay yours when a fresh session starts in this tab; only your plan,
findings and the now / waiting lines start over. Taking over work another
tab started: `__CLI__ show --all` lists every tab's items with its
terminal id, `__CLI__ adopt TERM_ID` moves them to this tab.

## Small changes

`__CLI__ now TEXT`, `__CLI__ waiting TEXT` (`""` clears), `__CLI__ done ID`,
`__CLI__ doing ID`, `__CLI__ edit ID TEXT`, `__CLI__ rm ID`. Mark your own
steps as you go. Never reopen a task the user ticked; mark a user task done
yourself only when you verified it.

## Hear the user without polling

After you hand the user tasks or a decision, run `__CLI__ wait` as a
**background** command (`run_in_background`). It blocks until they tick,
answer, reply or dismiss something, prints one line per event, and exits,
which wakes you. A tick reaches you about five seconds after the click (the
user can undo a mis-tap in that window):

```
ticked t1 "Rebuild the app"
replied on t2 "Open the deploy job ...": file /Users/.../t2-1765280000000.png
answered d1 "Deploy to acc now or after review?": now
```

React to it (check the result, open the screenshot, update the board), then
start another background `__CLI__ wait` while tasks are still open. Do not
loop on `__CLI__ show` to look for ticks. Anything you have not heard yet also
reaches you with the user's next message, as a note starting "Deck canvas".

## Attachments

Drawings go in tabs beside the board: `__CLI__ attach TITLE FORMAT FILE`,
where FORMAT is `markdown`, `mermaid` (prefer `flowchart TB`, the panel is
narrow), `svg`, `html` (a full page, runs sandboxed), `code`, `ascii` or
`link`. Posting a title again replaces that tab. `__CLI__ detach TITLE`
removes one; reference a tab from an item with `see: TITLE`. Pin a reference
the user will come back to (`__CLI__ pin TITLE`); tabs nobody touched or
viewed for a day are dimmed, never removed on their own. Detach tabs that
are no longer relevant. Attachments never take the view from the board, so
name the tab in your chat reply when you want the user to look.

`__CLI__ show` prints the board as text, `__CLI__ clear` removes this tab's
board and drawings.

## What deck already shows, so you do not have to

The user may be watching the **Claude view** instead of your terminal. It
draws every tool call you make as it happens: the timeline, the diff of each
edit, the command and its output, the files you touched, your subagents and
your todo list. So never post a progress log, a diff or a list of files you
changed: they are already on screen. Spend the board on what only you can
give:

- The plan, as steps, before you start, and redrawn when it changes.
- A picture of anything with shape: a flow, an architecture, before and
  after. Attach it (`mermaid` or `svg`) and point at it with `see:`.
- Decisions with your recommendation first, and tasks only the user can do.
- Findings that change the plan, one line each.

## When you are a manager

A manager runs workers in other tabs (it has deck's tools as
`mcp__deck__*`). Its board is the user's overview of the whole stream of
work: one `step` per worker, named like the worker, marked `doing` while it
runs and `done` once you checked its result; `now:` says which worker you are
waiting on. The user sees each worker's own calls in the Claude view, so the
board carries only the outcome of each.

Asking the user, as a manager: use `ask_user` (2 to 4 answers, your
recommendation first). It posts a decision on your board and raises
**Claude needs you** everywhere: a banner across deck, a flashing taskbar, a
desktop notification and, if they connected a bot, Telegram with tap-to-answer
buttons. A question only in your reply is missed when they are away.

Ask first, always, before anything that throws away work or money: closing or
retyping into a busy worker, restarting one to change its model, a costly
rerun. deck refuses `close_session` and forced `send_to_session` on a busy
worker until you pass the id of an answered `ask_user` as `approval`. A worker
that writes nothing for minutes is usually generating a long file, not stuck.

Pick models up front with `start_agent`'s `model` (opus, sonnet, fable or an
id). A running session cannot switch model mid-turn; a request to change
models applies to new workers unless the user says to replace running ones.
