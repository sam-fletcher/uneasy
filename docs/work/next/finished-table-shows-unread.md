---
title: "A finished table's profile row shows unread chat like any other"
order: 56
---

The owner ruled (design round 19, `R19-40-A`) that a "Game over" row on the profile shows the blue
dot and "N unread" when there is chat the player hasn't read, exactly as a live table's row does.
The dot means "new since you looked" wherever it sits, and the Finished heading already keeps these
rows below every table that wants a move. As built, the row hides it: bob posting in a finished game
leaves alice's row blank (`R19-09-profile-fin`).

Change `const unread = $derived(ended ? 0 : t.unread_count);` in `TableRow.svelte` to use
`t.unread_count` whatever the phase, update the comment around it, and flip the test in
`TableRow.test.ts` that asserts a finished row shows no count (it should now show "N unread" and the
dot). Nothing else changes: the server already sends the count for finished tables.

**Files:** `lib/components/profile/TableRow.svelte`, `lib/components/profile/TableRow.test.ts`.

**Model:** Haiku.
