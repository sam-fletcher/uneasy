---
title: "At two players, should a round-3 take of a peer still ask its taker for a track?"
checked: "The private rulings, 'Points replace the ANY bidding' and the three after it: they fix the rule that a round-3 take scores nothing for its taker at two players, and that a peer's track is picked by whoever gains it. They do not say whether the pick is still asked for when the peer can score nothing. The private decisions file, 'Points replace ANY: the screens': it draws the peer-track chips on the claim sheet for every make and take, with no two-player exception. The peer-track item's note (PR #426) built the chips as ruled. None of these settles it, because the rule that makes the pick pointless (the two-player zero) came in the ranking item, after the chips."
---

At two players, a peer taken in round 3 scores nothing for its taker (the ruling), so the track the
taker picks on the claim sheet changes no number. The sheet still asks for it. The board follows the
fact and says nothing about it: no sealed mark on the taker's box and no "+0" line under the board.

I left the chips as they are, as the brief said. The ranking itself is right: the taker scores 0 for
the peer, as the ruling says, and the 5 for holding the asset still counts. A unit case and an
integration test pin that.

What the owner would settle, for a round-3 take at two players:

- **Leave it** (as built): the chips ask for a track that scores nothing, and the board is silent.
- **Skip the pick:** the sheet's peer step would be only the take's note.
- **Keep the pick but say why it is worth 0** on the sheet, in one line under the chips.

Whichever the owner picks is a small change in the claim sheet's peer step (and `sealedPeers` in
`frontend/src/lib/prologue/points.ts`, which already gives a round-3 two-player take the values file's `twoPlayerRound3Take`).
