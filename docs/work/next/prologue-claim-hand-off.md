---
title: "After your own Prologue claim the copy starts at once, and the claim's first chat line names the tile"
order: 42
after: next/watcher-copy-fade.md
---

The watching-and-handing-off board (2026-12-08; private design canvas, page `p1`, artboards `WH1-60` and
`WH1-61`) answered the question about the seconds after your own claim.

- **The copy starts at once.** Drop the six seconds on your own screen (`JUST_CLAIMED_MS`, the
  `justClaimed` term in `PrologueView`'s `copyOf`) and the scroll to the claimed tile
  (`pulseClaimedTile`). The green "✓ Claimed … · made N assets · took …" line in `ChoiceStatus` goes for
  your own claim: it was scrolled off screen, and chat already says what the claim did. The switch from
  your own screen to the faded copy is the "your part is done" moment. How it moves is the Motion board's
  (`questions/motion-own-claim-to-copy.md`); build it plain and leave the motion to that answer.
- **The claim's first chat line names the tile, adding no line.** Every claim's first line is the
  "created …" line for the tile's own asset: `recordPrologueChoice` makes that asset and calls
  `EmitAssetCreated` unconditionally, before the sheet's side effect (a title's marginalia, a law or
  rumor) and before `processPrologueCardClaim` makes or takes each card in the tile's card order. So the
  name rides on that line: "alice claimed **The Paramour** and created *Ring of office*", then the rest as
  today, in the same order. This holds when every card is a take, too: the tile's own asset still comes
  first. The tile's name is logged nowhere today, and the owner doesn't want a line of its own, to keep
  chat from flooding.

Verify: a claim as the claimer at 375px goes straight to the copy. In chat, one claim that makes its
cards and one whose cards are all takes: each opens with the line naming the tile, and neither posts an
extra line.
