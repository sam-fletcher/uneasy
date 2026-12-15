---
title: "The caster reads an empty roll while the roll's own fetch is out"
order: 347
---

Found reviewing #505. `castRollAnswer` (`ws-handlers.ts`) puts the roll on screen as cast, with
`activeRollDice`, `activeRollVotes` and `activeRollParticipants` all `[]`, until its fetch lands (the
deliberate fix for the caster seeing the step before). For that time the roll panel draws a roll with
nobody in it: the reviewer saw the caster's line read as having no dice. It lasts as long as the
fetch (a second or more on a slow line, up to the three tries).

Checked against the code: the three arrays are emptied in `castRollAnswer`; I did not find the exact
wording the reviewer saw (`rollFooter.ts` has "no dice left" for a readied participant with nothing to
add), so check what the panel draws for a roll with no participants first.

Likely fix: the panel draws a loading state for a roll with no participants yet, or the cast's answer
carries the roller as the one participant it already knows.
