---
title: "Dice roll footer: the green done button, honest labels, \"no dice left\", and Shake-Up leverage lasting"
order: 230
---

Owner rulings of 2026-12-04 (private DECISIONS, Screen anatomy, "Done, but you can still change it"; the
rulings file's "Dice rolls" lines are amended to match). All in `DiceRollPanel.svelte` and its tests, plus
the plumbing a plan roll needs to draw a grey copy. Build from the board's canvas (private; the owner has
the link), pages `p1` and `p2`:

1. **Readied with dice left: the green done button.** The grey secondary "Unready" becomes
   `action-btn done-btn active` reading "Ready ✓ (tap to add dice)", full width like the roll's other
   buttons (`P1-13`, `P1-23`). Not "(tap to undo)": commitments are one-way, a tap only reopens the dice.
   The lock is unchanged. Its look (an outline since pass 2) comes from `shared/doneButton.css`, which
   `square-button-outlines` changes; this item only uses the class.
2. **The Shake-Up roll's "Rolled" label goes** (`P1-18`): the roller is the only participant, so the tap
   resolves at once; the busy "…" covers the moment.
3. **"Readying now rolls the dice." moves to right under the main button,** out of the footer under the
   tally (`P1-16b`).
4. **The roller's button says "Ready" / "Commit and ready" while others still owe,** and "Roll" /
   "Commit and roll" only when theirs is the last Ready (`P1-15`, `P1-16`). The roller gets no
   "Readying now…" line, since the label says it.
5. **No dice left: a grey copy, and the list says why.** A participant who is readied automatically
   (nothing left to commit) no longer keeps their own screen with a disabled "Ready (nothing left to add)"
   and its sentence. They see the round-16 grey copy of the first waiting participant's screen, drawn as
   that player, as the Shake-Up already does (`copy` prop, `copyGuard`, `[data-watching]`). Nothing is
   added to the copy for them. The list of players says it for everyone: `rosterStatus` gives
   "interfere · no dice left" / "aid · no dice left" for a readied participant who can't commit, and
   "no dice left" in place of "no dice" (`P2-02`, `P2-03`, `P2-04`). Check the actor's case against the
   rulings file ("the actor gets no exemption") and keep the rule: a participant done with no way back
   watches a copy.
6. **Shake-Up roll: a line under LEVERAGE FROM YOUR RETINUE,** "A leveraged asset stays leveraged for
   Knowledge and Power." (Esteem), "… for Power." (Knowledge), no line in Power (`P2-41`). Leverage lasts
   the whole Shake-Up; the player needs that to decide how many to leverage.

Watch: a copy for plan rolls is new (today `copy` is only passed by `ShakeUpView`), so who is the first
waitee, and what the copy shows of the dice drafts it can't see, are the seam to get right. Every copy
stays a copy of a player the game waits on, so the green never appears on one.

**Model:** Sonnet (a server-state-to-copy seam, not Haiku work).
