---
title: "Your own retinue: “Reminders are off. Enable in your Profile ›”"
order: 64
---

Ruled by the owner on 2026-12-04 (private DECISIONS: "The Help panel", last bullet; board `R19H-60` on
the private canvas's `r19help` page). Help's Goal tab drops its notifications line
(`help-panel-redraw`), and this takes its place where a player can act on it.

**Today** `RetinueView.svelte` shows the reminders line (`reminderLine` in `lib/playerActivity.ts`)
only on other players' retinues, while the game waits on them; on your own it's suppressed (the
comment calls it a scold). That stays as it is for others (a warning notice, ruled in round 18).

**New, on your own retinue,** under the title, whenever your reminders can't reach you:

- **When:** the reminder state is `off` or `no_device`, whether or not the game waits on you.
- **Not** for `exhausted`: the 30-day give-up, which Profile can't fix.
- **The row:**
  - A tappable row (`tapRow.css`, `RowMark kind="arrow"`) that opens `/profile`, scrolled to its
    Notifications section. Give that `<h2>` an `id` and link to it.
  - The warning mark, then the words in the warning orange, then the › mark.
  - The words, for both states: "Reminders are off. Enable in your Profile". They fit one line at 375px
    in the board.
  - If they wrap on a narrower screen, the owner's fallback is "Reminders are off" as the title with
    "Enable them in your Profile" as its subtitle (`ChecklistRow` has the title-and-subtitle shape).
- Rewrite the comment that says the line is suppressed on your own retinue: the rule now is "a warning
  appears only where the viewer can act on it", and on your own you can.

Files: `RetinueView.svelte` and, for the anchor, `routes/profile/+page.svelte`. Independent of the Help
redraw (different files); either can land first.

**Check at 375×812:**

- Your own retinue with reminders off (Profile → Remind me → off) and with no device.
- Another player's retinue, unchanged.
- The row opens Profile at Notifications.

**Model:** Sonnet.
