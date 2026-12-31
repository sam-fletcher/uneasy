---
title: "A spec reads the page before it has drawn"
---

A spec takes a value from the page with a one-off read (`allInnerTexts`, not an `expect` that waits), before the page
has drawn it. Under load the read is of an empty box, and a later comparison fails.

## Sightings

- 2026-12-31 (this PR, open): `frontend/tests/e2e/demand_hand.spec.ts`, "the card: the same four draws…", reads `countsBefore` from the steppers before their digits are drawn; it failed once in a full run and passed alone.
