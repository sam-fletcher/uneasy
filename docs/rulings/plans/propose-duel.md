# Propose Duel

- **Until a bout resolves, each side sees only its own die, and the responder answers blind.** The declaration is public. Masking is per viewer, and the WebSocket payload never carries a die. Getting this backwards was the audit's worst finding. [FINDINGS Tier 1 #1]
- **Dice set aside by a tie on the final bout are won by nobody.** A drawn one-on-one can roll zero result dice, a forced mar. Only later bouts can take set-aside dice. [FINDINGS Q10]
- **On a make, the victor takes a number of the loser's staked assets equal to their result, and the take is mandatory.** On a mar, the opponent takes exactly the difficulty (capped by what's claimable) or spares the loser, all or nothing, logged as a public act (principle 6).
- **When the budget covers the whole pile or is zero, the claim applies itself.** A genuine subset pick still asks. [notes/duel-hidden-info]
- **Stakes are any owned, non-destroyed asset, including leveraged ones** (the book says so, p.69). Each duellist stakes at least one and at most 1 plus their esteem status, capped by what they own so nobody commits to more than they have.
- **Staking is blind until both have committed.** The count isn't stored before then, and the "lays N on the line" posts wait for both, or the first commit would leak it.
- **The duellist is always a peer, by default the main character.** The rules blur player and character, but a duel is peer against peer. The UI asks who fights for you; there's no "fight myself" wording.
- **Arms or wits is narrative only, so it's stated in the heading.** Initiative shows only in the bouts phase, where it matters.
- **The type is "a duel of wits" or "a duel of arms" wherever a sentence says it: the heading, the log, the festivity banner; the chip that picks it says "Wits" or "Arms" (owner, 2026-12-02).** The book's phrase (p.60). One phrase per game value, so "trial" goes. *Reversed the same day: the owner saw it built (PR #244, closed unmerged) and kept today's words, the chip "Wits / Trial" and the heading "a trial of wits".*
