---
title: "Difficulty without “status”: the rank and difficulty piece"
order: 63
---

The owner is taking the word "status" out of the UI, to make the game easier to learn. The engine
doesn't change: status is never stored, every number stays as it is, and no outcome moves. What
changes is how a plan explains its difficulty. Today the meter's reason line says "…status on the
power track: 6 minus rank 2 is 4" (`lib/plans/difficulty.ts`, `statusReason`). Ruled on 2026-12-02,
design board round 20 (private canvas page `r20`, rows 6–9; the ruling is in the private decisions
file under "Screen anatomy" → "Difficulty without status").

**Build the piece** (boards `R20-60-as-asked`, `R20-90-chosen`). It replaces `DifficultyMeter` /
`PlanDifficulty` for every plan that rolls. It has two lines, each labelled at its start:

- **RANK:** a thin line across a 1–6 scale. The rank fills it in the player's colour, from the easy
  end when the difficulty IS the rank (Seek Answers, Propose Decree, Spread Propaganda, Chronicle
  Histories, Spread Rumors on an asset that isn't a main character), or from the hard end when it is
  6 − the rank (Exchange Courtiers, Propose Duel, Spread Rumors on a main character, Host
  Festivity). A short tick marks the end it fills from. A chip sits where the fill stops: the
  player's shape, the track's code and the rank (`■ POW 4`).
- **DIFFICULTY:** 1–6, aligned under the line, so the chip sits over the difficulty. The difficulty
  is the large orange figure; the others are small and faint.
- No sentence of arithmetic, no "status", no "a lower rank is better", no ordinals.

**When something moves the difficulty off the rank's stop** (boards `R20-92`–`R20-95`): the stop's
number gets a ring, and an orange bracket under the row runs from it to the real difficulty.
The words under the bracket start with the signed change and repeat neither the final number nor
the track: "+2 from artifacts invoked", "+1: bob outranks you", "+2 from the vote" (the vote can
also lower it: "−1 from the vote").

- **Chronicle Histories:** the ring is the knowledge rank, the bracket the artifacts invoked, growing
  live as the preparer ticks them in the pre-roll. This replaces the two-colour bands.
  `DifficultyMeter`'s `nextLabel` prop has no caller and goes with it.
- **Make Demands:** the base is the targeted plan's own difficulty with its own RANK line, and the
  bracket is the power gap.
- **The decree vote** (`adjusted_difficulty`): the bracket replaces "The vote moved it from 3 to 5."
- **Make Introductions:** no RANK line, only the DIFFICULTY row, with 2 ringed and the bracket for
  the peers.

**Choosing a target in preparation** (boards `R20-72-pick-opens`, `R20-91-picker-chosen`): the
target-player chips become a vertical list, the whole row the button. The chosen row opens to the
same piece. A closed row is the name, then the full rank chip and "Diff. X". This applies to
Exchange Courtiers (`courtiers/PrepForm.svelte`) and Propose Duel (`duel/PrepForm.svelte`).

**Spread Rumors** (`rumors/PrepForm.svelte`; boards `R20-100-rumor-mc`, `R20-101-rumor-other`): the
"Asset owner" chips stay. The asset cards become the same vertical list, with the same closed rows
(asset glyph, name, the main character's star, chip, "Diff. X"). A main character's difficulty is
its owner's esteem from the hard end; any other asset's is the preparer's own esteem rank from the
easy end, whoever owns it. So the open piece turns round between two of one owner's assets. The
star is what makes that legible: keep it, and add no words.

**Host Festivity:** where the meter sits in an event with no single roll is still the open point
in `plan-watcher-leftovers`. Its "Roll · difficulty N" button and the "standing" tooltip
(`festivity/SocializingTurn.svelte`) lose the tooltip either way.

**Watchers** see the same piece (it is worked out from state every player holds, as the meter is).

**Tests:** the reason strings are pinned in `difficulty.test.ts`, `ExchangeCourtiersPanel.test.ts`,
`ProposeDuelPanel.test.ts`, `SpreadRumorsPanel.test.ts` and `ChronicleHistoriesPanel.test.ts`. Replace
them with tests of the structured view (which end it fills from, the stop, the pushes) rather than
of wording. Verify at 375px as the actor and a watcher, for one plan of each direction, a Spread Rumors main character and another asset, Chronicle at
0 and several invocations, a Make Demands with and without a gap, and a decree after the vote.

**Model:** Sonnet. Frontend only: `difficulty.ts` grows a structured result (rank source, direction,
base, pushes) in place of its reason strings.
