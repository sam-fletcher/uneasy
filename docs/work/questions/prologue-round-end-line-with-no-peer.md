---
title: "Should a Prologue round that gained no peer still post its end line?"
checked: "Private RULINGS, 'Points replace the ANY bidding' and the rulings after it, and DECISIONS, 'Points replace ANY: the screens' (Q8): they say one log line at the round's end, with the podium mark, says where each new peer serves. None says what a round with no new peer posts, so it is open."
---

The round-end line ("Round 2 is over. *Lady Joan* serves carol in Power.") exists to reveal the
tracks picked in the round. A round in which every claim made no peer (no heart was made or taken)
has nothing to reveal, so the build posts nothing, to keep the chat from gaining a line per round for
no information.

The alternative is a bare "Round 2 is over." as a boundary marker. The build can switch with one
condition in `emitPrologueRoundEnd` (`handler/prologue_peer_track.go`).
