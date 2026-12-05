---
title: "Square buttons: the secondary and the done button become outlines"
order: 240
---

Owner rulings of 2026-12-04 (private DECISIONS, Screen anatomy, "The square buttons"). Five looks, every
square button one of them: main, secondary, greyed out, done, Submitted. **Filled is the step's next
move; an outline is anything else you can press.** Build from the board's canvas (private; the owner
has the link), page `p2`:

1. **Secondary** (`shared/actionButton.css`, `.action-btn.secondary`): no fill, 1px deep-gold border
   (`--color-accent`), deep-gold words (`--color-text-gold`, so a watcher's copy greys them; the
   watching-colour test holds the rule). Hover lightens the border (`--color-accent-hover`). Built, it
   was the raised fill, grey border and main-text words of a text field or an option card, which stay
   as they are (`P2-12`, `P2-22`).
2. **Done** (`shared/doneButton.css`, `.done-btn.active`): no fill, 1px `--color-success` border, words
   and ✓ in the success green; the hover rule still pins it (`P2-32`). Used by the Prologue track and
   closing, the Shake-Up reaction, and the dice roll once `roll-footer-done-and-no-dice-left` lands.
3. **Greyed out and Submitted unchanged** (`SimultaneousRevealInput.svelte`'s `.submitted`).
4. **The bare button:** Spread Rumors' take step "Back" (`plans/rumors/TakeAssets.svelte`) is
   `class="action-btn"` with no variant, so the browser draws its own light-grey button (`P2-11`).
   Make it a secondary. Worth a guard: a test that fails an `.action-btn` with no variant.
5. **Docs:** `docs/STYLE_GUIDE.md`'s button recipes and table, the header comment in
   `actionButton.css` ("THREE LOOKS"), and `/dev/styleguide`'s Buttons section (add the done and
   Submitted looks, so all five are in one place).

Shoot before and after at 375px: a roll step with Commit / Pass, a stacked pair, Edit on a law, the
Prologue closing, a Shake-Up reaction, and a watcher's copy (the gold outline must grey out).

**Model:** Sonnet.
