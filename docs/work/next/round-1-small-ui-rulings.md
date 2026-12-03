---
title: "Three small rulings: Liaise's “the parting”, the Ready footer, used fate chips greyed"
order: 64
---

Ruled by the owner on 2026-12-03 (private RULINGS: Clandestinely Liaise, Dice rolls, Make Introductions).
Independent, display only; one session can do all three.

1. **Liaise's last phase heads its step "the parting"**, not "when will I see you again?". A heading is
   a plain phrase that is true for everyone it names and everyone watching, with no "you" and no question.
   The other three phase names stay. Change `lib/plans/stepLabels/clandestinely_liaise.ts`, and drop
   the `BOOK_TITLES` exception in `stepLabels.test.ts` so the no-"you" test covers every label.
2. **The Ready footer** (`DiceRollPanel.svelte`, `footer-summary`): drop "N of M ready", because the
   who-line and the clocks already say who hasn't readied. For the last player still to ready, say what
   pressing it does: "Readying now rolls the dice." Keep "Opposing leverages will unready you."
   `DiceRollPanel.test.ts` pins the old text.
3. **Make Introductions' used fates** (`introductions/ResolvePeer.svelte`): a fate already given is a
   greyed chip with its reason naming who received it ("Broken journey · Lady Vane"), with no
   strike-through. Strike-through means destroyed or cancelled in this app; unavailable options are
   greyed with their reason. Retire `.fate-used` in `planPanel.css` (and its `sharedRecipes.test.ts`
   entry) if nothing else uses it. No running list of fates comes back.
