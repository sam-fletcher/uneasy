---
title: "Views that can miss what changed while the phone was away: re-read three, pin two"
order: 341
---

A view that fetches state for itself and refreshes it on live events misses what happened while the socket was away
(`docs/decisions/recurring-bug-shapes.md`, "A view that holds state it fetched for itself…"). The page announces each
resync as `TABLE_RESYNCED` (`lib/ws.ts`). Both lists below come from the sweep in the PR that made the Shake-Up
screen, the ending vote, the delay vote and the war list read again on it.

## Re-read these three

None was shown stale in a browser, so each needs its red spec first: cut the socket for real
(`frontend/tests/e2e/helpers/sockets.ts`).

- **`ReAimPanel`** reads the options a re-aimed plan can take (`getReAim`) once per plan id. An asset
  broken, or a peer taken, while the phone was away leaves a choice on screen the server will refuse (the
  refusal then reloads them).
  Needs a re-read that does not reset `loaded` (no "Loading…" flash) and keeps the pick.
- **`liaise/ThingsWeShare`** reads which assets the preparer already reads in full (the look marks) on
  `SECRET_READ_EVENTS`. A grant made while away leaves a mark wrong; the list is never shortened, only
  marked, so it is cosmetic. Add `TABLE_RESYNCED` to the names its effect listens for.
- **`seek/RevealSecret`** reads the same marks for a Make Demands stand-in's reveal list
  (`getSeekRevealMarks`), on the same `SECRET_READ_EVENTS` and with the same fix: add `TABLE_RESYNCED`.

Also left as it is: `SimultaneousRevealInput` reads on `TABLE_RESYNCED` and its events, but its read is not
newest-only (it waits for the hand-off), so a reveal answered out of order can still show an older count; give
it `lib/latestOnly` if a spec ever shows it. (`EndgameVotePanel` is newest-only now.)

## Pin these two

These are right today for a reason nothing holds, so no listener was added:

- **`ProposeDuelPanel`** (a bout declared while away; `views_reconnect.spec.ts` was green without a
  listener, and the spec was dropped). Its duel state is read on mount, on five `duel.*` events and in an
  effect on `duelRes.phase`, which re-runs on a resync only because the page reassigns the plan and
  `parseResolutionData` makes a new object. If that effect is ever keyed on the phase's value, a bout
  declared in the same phase is missed. Wants a spec that holds it.
- **`HostFestivityPanel`** and **`PlanPanel`'s eligibility** were read, not run: both draw from props the
  page re-reads (the plans, the eligibility key), so a change inside a plan reaches them with the plan.

Pinned already (`views_reconnect.spec.ts`, green without a listener of their own): the chat (a message sent
while away), the dice roll panel (a leverage die added while away; the woken screen draws what a fresh page
does). The Prologue and the war panel have their own specs (`prologue_reconnect`, #510's).

Done when the three read again, and each of the two has a spec that is red without whatever makes it current, or a `TABLE_RESYNCED`
listener that is, with the one-line reason in a comment.
