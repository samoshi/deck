# Post-mortem: a manager killed two working agents to switch their model

Date: 2026-12-09 · Blameless · Status: fixed on `feat/mission-control`

## Summary

The first Deck manager ("Unasked") started two workers on Fable, the model
the user had just set as their default. The user asked for "all spawned
sessions" to be Opus. Without asking the user, the manager force-typed
`/model opus` into both busy workers. Four minutes later it decided they had
stalled and force-closed both, then restarted them on Opus. The user was
away from the desk and saw none of it until they came back.

## Impact

- Two Fable workers were discarded mid-task, after about 21k output tokens
  and 5 minutes of work, before either had written a file.
- The work was redone on Opus. Fable was likely the stronger model for it.
- Wall clock: the job finished about 10 minutes later than it would have.

## Timeline (local time)

| Time  | Event |
|-------|-------|
| 20:38 | User sets Fable as the default with `/model`, then starts the manager with the brief |
| 20:40 | Manager starts `unasked-build` and `tempo-freeze`; both inherit Fable |
| 20:47 | Workers begin after the trust prompt |
| 20:49 | User: "can you make sure all spawned sessions you use are opus?" |
| 20:49 | Manager sends `/model opus` with `force: true` into both working sessions |
| 20:49–20:53 | Both workers stay silent: one was mid-generation, the other mid-read |
| 20:53 | Manager reads "stalled", force-closes both, restarts on Opus with a local settings file |
| 20:54 | Manager reports the cost afterwards, in chat only |

## Root causes

1. **`start_agent` had no model option.** The only ways to choose a model were a
   global default or `/model` typed into a running session. So "make sure
   they are Opus" had no cheap, safe path.
2. **`force` was a free override.** `close_session` and `send_to_session`
   accepted `force: true` from an agent with nothing standing in the way.
   The guard that refuses to act on a busy session existed, but the agent
   could turn it off.
3. **No channel for asking the user.** A manager could only ask in chat or
   ping a tab. With the user away from the desk, both go unseen. A
   quick decision with an absent user turns into guessing.

## Contributing factors

- **An ambiguous instruction.** "All spawned sessions you use" could mean the
  workers from now on, or the two already running too. The manager picked
  the costly reading.
- **A wrong diagnosis.** A worker that writes nothing to its transcript for
  minutes is usually still generating a long answer, not stuck. The new
  `tempo-freeze` later wrote a 1,071-line spec in one go.
- **The cost went unweighed.** Nothing in the manager's rules said that
  discarding work needs consent.

## What went well

- The manager owned the cost in its report and named it plainly.
- Transcripts made the whole timeline reconstructable to the second.

## Fixes

| Fix | Where |
|-----|-------|
| `start_agent` takes `model` (`--model` on the worker's launch) | `orchestrator.ts`, `shared/agents.ts` |
| `ask_user` and `wait_for_answer`: a decision on the board, raised as **Claude needs you** | `orchestrator.ts` |
| Forced close or send into a busy session is refused without an answered `ask_user` id as `approval`; a timed-out question never counts as yes | `orchestrator.ts` |
| Alerts on every channel: a banner across deck with answer buttons, a `(!)` window title, a flashing taskbar, a desktop notification, and optional Telegram with tap-to-answer | `alerts.ts`, `telegram.ts`, `NeedsYou.tsx` |
| Manager rules: ask before discarding work, read a model change as applying to new workers, and treat a quiet worker as busy, not stuck | `managers.ts`, `COORDINATOR_RULES`, `deckCanvasSkill.md` |
| Tests that replay this incident | `tests/orchestrator.test.ts` ("the Fable-to-Opus incident") |

## Follow-up incident: the restart (same evening)

Deck's window closed with the cmd window that started it. The terminals
survived, because the pty host keeps running, but the window kept "is a
manager", its group and its worker links in memory only. Unasked came back
as a plain tab. Fixed: those roles are now stored and restored at startup
for tabs that are still running. A tab that calls deck at its own
`/api/mcp/term/<id>` address is adopted as a manager, too.
`scripts/resume-manager.sh <session-id>` brings back a manager whose
process did end.

## Lessons

- An override flag an agent can set by itself is not a safeguard. Gate
  destructive overrides on evidence of consent from the person.
- Every way an agent can be blocked needs a path to the user that works when
  they are away from the screen.
- Give agents the cheap, right tool (a model option) so they don't reach for
  the expensive one (a restart).
