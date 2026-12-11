---
title: "At two players, should a round-3 take of a peer still ask its taker for a track?"
checked: "The private rulings, 'Points replace the ANY bidding' and the three after it: they fix the rule that a round-3 take scores nothing for its taker at two players, and that a peer's track is picked by whoever gains it. They do not say whether the pick is still asked for when the peer can score nothing. The private decisions file, 'Points replace ANY: the screens': it draws the peer-track chips on the claim sheet for every make and take, with no two-player exception. The peer-track item's note (PR #426) built the chips as ruled. None of these settles it, because the rule that makes the pick pointless (the two-player zero) came in the ranking item, after the chips."
---

At two players, a peer taken in round 3 scores nothing for its taker (the ruling), so the track the
taker picks on the claim sheet changes no number. The sheet still asks for it. On the board the
sealed mark follows the same fact: the taker's own box draws no mark (it would say "+0"), and the
other player sees a line under the board reading "+0 ANY when the round ends" for it.

I left the chips as they are, as the brief said, and drew the board from the fact rather than
hiding anything. The ranking itself is right: the taker scores 0 for it, as the ruling says, and
the 5 for holding the asset still counts. A unit case and an integration test pin that.

What the owner would settle, for a round-3 take at two players:

- **Leave it** (as built): the chips ask for a track that scores nothing, and the other player
  sees a "+0" line.
- **Skip the pick** and draw no line at all for the take, as the peer scores nothing on any track.
  The sheet's peer step would be only the take's note.
- **Keep the pick but say why it is worth 0** on the sheet, in one line under the chips.

Whichever the owner picks is a small change in `frontend/src/lib/prologue/points.ts`
(`sealedPeers`), `TrackBoard.svelte` (the line) and the claim sheet's peer step.
