# Prologue points 1: a peer's track on the claim sheet, ALL on a slot with no asset

Branch `claude/prologue-points-peer-track-c37f7d`, stacked on `claude/prologue-rounds` (draft PR #414).
The item was `docs/work/next/prologue-points-peer-track.md`, now deleted.

## What changed and why

A claim that gains a peer (a heart that makes or takes) now asks which track it serves on, and
the answer stays sealed from everyone else until the round it was picked in ends. A made peer
also gets a required serving marginalia. A slot with no asset reads ALL and records what it
scored. This is the first of the three points items (the design board's rulings are in the private
RULINGS and DECISIONS); `prologue-points-tiles` and `prologue-points-ranking` read what this lays down.

**Server**
- **Migration 077** (075 and 076 untouched): `player_cards.peer_track` (power / knowledge / esteem,
  NULL unless the card is a heart, enforced by a CHECK) and `prologue_slot_anys.points` (3 or 11,
  NULL for a row from before this). Both nullable, so the server still running during a deploy
  keeps working.
- **The claim route.** Two new body fields, `peer_tracks` and `peer_notes`. `planClaimSlots`
  (`planPeer`, in `handler/prologue_peer_track.go`) checks them before any write: a track for
  every heart slot that makes or takes, a marginalia for every made heart. A body with no
  `peer_tracks` field at all (an old tab) gets the existing reload 409; one that has the field and
  leaves a heart out gets a 400. A take overwrites the track. A made peer's marginalia is written
  at position 1, with the ordinary `marginalia.added` line straight after the peer's own line. A
  taken peer gets only the take's own note.
- **The seal.** The only two paths that sent raw `player_cards` rows are gated:
  `GET /prologue/cards` (`redactPeerTracks`: the viewer's own cards keep the track, another
  player's keeps it once its round is over) and the `prologue.choice_claimed` broadcast
  (`withoutPeerTracks`: every row stripped). The claim's reply is built from the unstripped rows,
  so the claimer learns their own pick from it. The committed-hearts reads select their own columns
  and the dev routes drive the real claim route, so neither carries the column (checked, not just
  assumed: `git grep` for every reader of `player_cards`).
- **Log.** A claim's lines name a peer and never its track. The claim that ends a round (all three)
  posts one `prologue.round_ended` line, inside its transaction and before the ranking entry, with
  the podium mark: "Round 2 is over. *Lady Joan* serves carol in Power. *Brother Aldric* serves dave
  in Esteem." A heart with no track (a game parked across the deploy) gets no entry, and never an
  error. A no-asset slot now reads "alice gained no asset, and 11 on every track".
- `game.SlotAnyPoints` gives the 11 or 3 (3 when the claimer already holds the card).
- The dev seed (`devClaimBody`) sends a Power track and a marginalia, so the seeded states still build.

**Client**
- The claim sheet: `PeerTrackPick.svelte` (the sentence, three `Chip`s, the padlock line, and for a
  made peer the marginalia box, which appears once a chip is picked and has the track's grey
  placeholder), driven by `claimSheet.svelte.ts` (`track` and `peerNote` on each slot) and
  `claimSteps.ts` (a peer step is complete only with its track, a made one with its marginalia too).
  A take of a peer is now a step to open even when its asset has no room for a note, because the
  track is still asked. `peerTrack.ts` holds the words.
- **The claimer's own track survives their own echo** (`claimApply.ts`, `keepTrack`): an incoming
  row with no track keeps the one held for the same card, but only for the same holder and the same
  claim, so a take by someone else, or by the same player in a later claim, never keeps a stale pick.
  `PrologueView.svelte` is not touched: it already routes both the reply and the echo through
  `applyCards`.
- `ALL_CODE` beside `ANY_CODE`, used by `TileSlot.svelte` and the claim sheet's "Nothing to take" row.
- Both new body fields are always sent, an empty list for a tile with no heart, so a current tab is
  never mistaken for an old one.
- `chatFeed.ts`: `prologue.round_ended` takes the podium mark.

## How verified

Against this branch's own code, on a private database and a private server on port 8173:
- `make check-fast`: passes.
- The whole integration suite (`make test-integration`, every package): passes. The held-routes test pins
  each route's event order, so its three Prologue claim cases gained the made peer's marginalia and the
  round-end line.
- **Each new test bites**, checked with `make bite`: the cards-read redaction (take it out and the
  sealed-track test fails), the broadcast strip, the old-tab 409, the round-end line, the claimApply echo
  merge, the step completion and the take-of-a-peer-is-a-step rule.
- The Prologue e2e specs, run against the worktree's server: `prologue_slots`, `prologue_copy`,
  `prologue_claim`, `prologue_screens`, `prologue_seeds`, `start_prologue`, and the new
  `prologue_peer_track` (all pass).
- 375px screenshots, before (the base branch's server) and after, of: a made peer's step before a
  pick and with Esteem picked; a take of a peer; a two-heart tile (A Place Far Away); the log after
  a claim with a peer and after the round's last claim; the no-asset chat line; a tile with an ALL
  slot. I opened every one.

**Did not run:** the full e2e suite (only the Prologue specs above), and nothing ran against production data. A game parked mid-choosing across the deploy was exercised
only by an integration test that nulls a track by hand.

## Behaviour changes to look at before merging

- **The two wordings that are the builder's** (the PR shows both): the round-end line, and the
  no-asset line's variants: "alice gained no asset, and 3 on every track" for the held-card case,
  and for a tile with two no-asset slots "alice gained no assets, and 14 on every track" (the points
  summed, "assets" plural).
- **No round-end line when a round gained no peer.** The item says the line lists every peer; with
  none I post nothing rather than a bare "Round 2 is over." (the owner dislikes chat floods).
- **A made peer holds one marginalia from birth**, so in rounds 1 and 2 (cap 2) its maker can add
  one of their own, where a card asset used to take two. The cap file is unchanged; this follows from
  the item. I changed `prologue_slots.spec.ts`'s cap test to count what the asset already holds.
- **`peer_track: null` is in the broadcast rows** (the field is present and null, not absent). The
  client treats null and absent alike.
- A made heart's serving marginalia is not sealed (the owner's choice; `prologue-seal-serving-marginalia`).
- **Other players learn a revealed track only from the cards read.** Nothing pushes it at round end
  (the ranking item already says the client refetches `/prologue/cards` then). Until that item lands, a
  client that does not reload will not show another player's track after the round ends; the log line does.
- Existing tests and helpers had to learn the new rule: every heart claim needs tracks, and a made
  heart adds a line. I updated them rather than relaxing the server. Beyond the item's `ANY`/`ALL` hunks,
  `prologue_slots.spec.ts` changed in: the cap test, the taken-asset marginalia assertion, and a
  `completePeerSteps` call before each claim; `prologue_copy.spec.ts` picks a chip in its claim loop.

## Open questions for the owner

Each has a file in `docs/work/questions/`:

- Should a round that gained no peer still post its end line? (I post nothing.)
  `docs/work/questions/prologue-round-end-line-with-no-peer.md`
- How should the chat line read when one claim has two slots with no asset, and for the 3-point case?
  `docs/work/questions/prologue-two-slot-no-asset-line.md`
- The round-end line's exact wording ("Round 2 is over. *Lady Joan* serves carol in Power.") is the
  item's draft, which it left to the builder; the owner sees it in the PR and no separate question is filed.

## For the ranking item

- **Other clients learn revealed tracks only on a reload.** Nothing refetches `/prologue/cards` when round 1
  or 2 ends (`PrologueView.svelte`, around line 281), so the ranking item must add the refetch it promised.
- **The deploy window.** The old server's `TransferPlayerCard` does not clear `peer_track`, so a take served
  by it keeps the previous holder's track (the new holder's row reads as the old pick). Only a game mid-choosing
  across the deploy is exposed.
- **At two players, a round-3 take** still asks for a track, which then scores 0 (an asset taken in round 3
  scores nothing for its taker at two players). Hiding the chips there is the ranking item's call, or an
  owner question.

## Noticed, not fixed

- `prologue_slots.spec.ts` still asserts `.detail-track` reads "any track" in the opened tile; that is
  the tiles item's screen (`PrologueView.svelte`), so I left it.
- `ANY_CODE` is still used by the hand strip, standing strip and board; the ranking item retires them.
- The two-slot no-asset line is only reachable on a tile whose two cards both lack an asset: I tested
  the wording, not that tile end to end.
