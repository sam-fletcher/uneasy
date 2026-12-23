---
title: "Re-read the Re-aim options and the Liaise and Seek Answers marks after a reconnect"
order: 342
---

Three views fetch for themselves and are read again only by their own triggers, so a phone that slept
through a change keeps the old answer until the plan changes. Found by the sweep in the PR that made the
Shake-Up screen read again on `TABLE_RESYNCED` (`lib/ws.ts`); neither was shown stale in a browser there,
so each needs its red spec first (cut the socket for real, `frontend/tests/e2e/helpers/sockets.ts`):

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
