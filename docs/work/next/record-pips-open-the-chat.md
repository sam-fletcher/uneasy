---
title: "Round pips on the Prologue's row, and the Shake-Up's pips open the chat"
order: 155
---

**Ruled:** the last bullet of the rulings in [The Prologue's chat](../../decisions/the-prologues-chat.md) (owner,
2026-12-27). It can be built apart from [the claim rows](prologue-claims-one-row-in-chat.md).

**What the board shows** (`PC2-30`; the canvas is private). On the Public Record's Events list, the Prologue's row gains
three pips at its right, numbered 1, 2 and 3, drawn exactly like the Shake-Up's E, K and P: a 20px square with a piece's
corner, filled gold when the round is done, outlined in gold while it is being played, quiet before. Each sits in a tap
area 44px square, side by side, so the row keeps its height. Pressing one opens the chat at the start of that round, as
a plan's line does. The Shake-Up's three pips become links the same way, each to the start of its act.

- Proposed, not put to the owner: a round or act that hasn't begun can't be pressed; and the Prologue's pips show from the start of the Prologue and stay for the rest of the
  game, as the Shake-Up's stay after it.

**What to build on**

- `PublicRecord.svelte` has the rows and `.pip`. `RecordJump` (`lib/recordJump.svelte.ts`) makes the jump, on a phone
  switching to the Chat tab only once there is somewhere to land, and reports a failure beside the record.
- `PublicRecord` has no prop for the round. The table page has it: `prologueChoosingRound`, the round while claims are
  open and null otherwise. Rounds before it are done, it is current, later ones are quiet. Null with the phase still
  `prologue` means two things: before round 1 opens all three are quiet, and once `game.prologue_ranking_step` is set
  (the closing) all three are done, as they are in every later phase.
- A pip is a `<span role="img">` today. One that can be pressed is a `<button>` whose name says where it goes ("Round 2,
  being played. Open in Chat", "Esteem, done. Open in Chat"). One that can't stays a picture.
- The server finds a post by its code and a row, plan or scene (`GetPostAnchor` in `handler/posts.go`). It has nothing
  for a round or an act, so it needs one more way to ask.
- The posts to land on: round 1 is `phase.changed` with `phase` "prologue" in `system_data`
  (safer than its body, "Prologue begins"); rounds 2 and 3 are
  `prologue.round_started` with `round` in `system_data`; an act is `shake_up.category` with `category`.
- **Games from before 2026-12-24 have no `prologue.round_started`.** Land on the round's first claim instead
  (its row, left shut, if the claim rows are built), or leave that pip unpressable: never an error on a tap.

`docs/style/components/public-record-lists.md` says the Prologue's row "does nothing when tapped": update it.

**When it is built,** delete the line "The record's pips: not built yet." from the decision. The other line there is the
claim rows'.
