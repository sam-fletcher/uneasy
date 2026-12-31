---
title: "A spec retries a press that already worked"
---

A helper presses until a thing is gone, inside one `toPass`. If the press works but the thing takes longer to go than
the check allows, every retry waits for a button that is no longer there, and the test times out.

## Sightings

- 2026-12-30 (this PR, open): `seeTheRoll` in `frontend/tests/e2e/roll_sheet.spec.ts` gives the button 200 ms to go; the small-screen dice test failed once in a 353-test run, waiting for "See the roll", then passed 20 times on its own.
