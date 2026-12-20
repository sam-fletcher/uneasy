# Design Principles

Started 2026-10-25, from the owner's ruling on the Spread Propaganda /
Spread Rumors pre-roll question.

This file exists because design is the hardest thing in this project to
reason about with clarity, and because the same handful of tensions keep
coming back wearing different clothes. A ruling that stays in one
conversation has to be re-derived every time; one written down here can be
*applied*, and — more usefully — *argued with*.

Each principle records the tension, the resolution, and the test to apply
next time. They are not laws. When a case doesn't fit, that's a signal the
principle needs amending, not that the case is wrong.

Moved into this repo on 2026-12-13, one file per principle. Code cites them as "principle N" or `DESIGN_PRINCIPLES` principle N: the file whose name starts with that number.

Paths starting `archive/` or `design/`, and a bracketed source such as `[PLANNING]`, name files in the owner's private folder (`adr/archive/`, `design/`), not in this repo. The rules files and the rulebook are private too: the private `CLAUDE.md` above the main checkout says where they are.

## Which principle to read

Read them all before any design call; then, for the case in front of you:

- Deciding where player-written text goes, or whether narration is optional → [1. Narration is a mechanical input, not decoration](1-narration-is-a-mechanical-input-not-decoration.md)
- Deciding what preparation fixes and what resolution may change → [2. Preparation is a sketch; resolution is the commitment](2-preparation-is-a-sketch-resolution-is-the-commitment.md)
- Adding or removing a gate, a confirmation or a required step → [3. A gate must buy more than it costs](3-a-gate-must-buy-more-than-it-costs.md)
- Tempted to enforce a social or table-etiquette problem in code → [4. Software is not the remedy for a social problem](4-software-is-not-the-remedy-for-a-social-problem.md)
- Hiding something in the fiction that the players already know → [5. The players always know; only the characters can be fooled](5-the-players-always-know-only-the-characters-can-be-fooled.md)
- An optional choice in the rules that the app could make compulsory or skip → [6. A "may" that drains the drama is a "must"](6-a-may-that-drains-the-drama-is-a-must.md)
- The app could do something the physical table can't, or skip something it does → [7. The table is the reference implementation](7-the-table-is-the-reference-implementation.md)
- A stored reference (an asset, a player) that may have changed by the time it's used → [8. A reference is a sketch too: re-aim the dead, leave the living alone](8-a-reference-is-a-sketch-too-re-aim-the-dead-leave-the-living-alone.md)
- Someone choosing for another player's plan (a Make Demands stand-in) → [9. A stand-in makes the choices; the plan stays the preparer's](9-a-stand-in-makes-the-choices-the-plan-stays-the-preparers.md)
- Writing a sentence in a step: an instruction, a fact about whose something is, or a record; when "you" may be used → [10. "You" is the reader](10-you-is-the-reader.md)
- A case no principle settles yet → [Open tensions](open-tensions.md)
