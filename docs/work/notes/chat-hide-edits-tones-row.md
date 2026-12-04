# Chat header: "Hide edits", one tier below Default, Tones as a › row

## What changed and why
The chat's "Hide bookkeeping" switch didn't say what it hid. An audit showed it hid two
tiers (Trace 10 and Minor 25) that the app never told apart: one CSS class drew both faint,
one threshold (Default, 50) hid both, and the unread badge and profile counts used the same
bar. So the owner ruled (2026-12-04):

- **One tier below Default: Trace.** `SeverityMinor` and `SEVERITY.MINOR` are deleted.
  Trace is optional edits (asset rename, marginalia edit, law edit, rumor edit) and no-ops
  (the three Clandestinely Liaise "could not … it no longer exists / was already destroyed"
  lines, and "No dice can be added — rolling immediately"). The focus passing to the next
  player moves to Trace too, as the owner's one stated exception ("the app makes it
  self-evident"), so its log line, its tests and its row anchoring are unchanged.
- **Liaise's "rewrote a marginalia on their partner's peer" stays Default**: it is the
  plan's own outcome, not an optional edit.
- **The switch is "Hide edits"**, on the left of the chat header. It keeps its localStorage
  key (`uneasy.chat.hideBookkeeping`) so nobody's saved choice resets.
- **Tones is a half-width › row on the right of the header**, the same row Laws and Rumors
  are in the closing recap (flag, "Tones", bare count, arrow), not a chip. "set" is dropped
  ("Tones 0"), superseding the 2026-11-26 wording. The row keeps the accessible name
  "Tones …", so every e2e `getByRole('button', { name: /^Tones/ })` still finds it.
- **Stale code and comments cleaned**: the tier comments in `model/severity.go` (Trace was
  "Reserved", Minor was "asset refreshed", which is now one Default batch post), the
  `rolls`/`system_posts` comments that said "Minor", the Shake-Up emitter comment that
  called the roll and the spend announcement Minor (they are Default), the test that built
  an `asset.updated` post the server no longer emits, and the `.log.minor` class (now
  `.log.trace`).
- No migration: posts already stored at 25 are still below the Default bar, so they stay
  hidden and faint.
- The Tones blue dot the owner asked about is **not built**; the question is filed as
  `questions/tones-blue-dot.md` with what it would take.

## How it was verified
Against this branch's own code:
- `make check-fast` — passes (Go unit, svelte-check, 3527 Vitest tests, hook and tracker checks).
- `make test-integration` on a private database — passes (all packages).
- Each changed test bites: with the header label reverted the render test fails; with the
  focus-pass post put back at Default, `TestFocusPassLog_PassFocus_Posts` fails (expected 10,
  got 50). Both restored.
- Playwright against a private server (`:8161`), 34 tests across `chat`, `tone_coalescing`,
  `table_shell`, `back_dismiss` and `sheet_swipe` — all pass, including the renamed
  "hide edits switch" test.
- Looked at the header at 375px and at 1280px (three columns, with the column name).

Not run: the full e2e suite (only the specs that touch the chat header, Tones or its sheet).
The header was not checked on a real phone.

## Behaviour changes to look at before merging
- The header reads `[switch] Hide edits | ⚑ Tones 0 ›`. Look at it on a phone, and with a
  long count if you like (it is a bare number, so two digits at most in practice).
- The focus-pass line now has severity 10, not 25. Nothing on screen differs.

## Open questions for the owner
- `questions/tones-blue-dot.md`: the Tones dot (when a tone changes, and at the lock): the
  Chat-tab rollup, whether the lock lights it for someone who has already seen the final list,
  and whether the lobby and closing rows wear it too.

## Noticed, not fixed
- `chatFeed.ts` still says "read bookkeeping as a compact ledger" in a comment about spacing
  runs of system posts. It is accurate prose, not the switch's name, so I left it.
