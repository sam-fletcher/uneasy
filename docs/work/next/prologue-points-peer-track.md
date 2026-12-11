---
title: "Prologue points 1: a peer's track and its marginalia on the claim sheet; ALL on a slot with no asset"
order: 101
---

Part of the points design that replaces the ANY bidding (owner, 2026-12-10; the Prologue
points design board, private DECISIONS "Simultaneous Prologue rounds" › "Points replace ANY:
the screens", and RULINGS › Prologue). Read both before starting. **Can run in parallel with
`prologue-points-tiles.md`**: this item owns `TileSlot.svelte`, `choosing.ts` and the claim sheet;
that one owns `PrologueView.svelte`, which this item must not edit (see "Where it lands" for how
the claimer's own track reaches the view without it). Both items edit
`frontend/tests/e2e/prologue_slots.spec.ts`, in separate hunks, which is fine; neither edits the
other's `describe` blocks in `prologueScreens.test.ts`: put this item's new screen tests in their
own `describe` blocks at the end of that file, or in a test file of their own.
`prologue-points-ranking.md` comes after both.

## What changes for players

When a claim gains a peer (a heart slot, made or taken), the peer's step on the claim sheet
asks which track it serves on. Everyone else learns the track when the round ends. A made
peer also gets a required marginalia saying how it serves.

- **The track pick**, inside the peer's step: "*Brother Aldric* serves you in…" and three
  chips, Power, Knowledge and Esteem, which finish the sentence. It is required before Claim
  and fixed once claimed. Whoever takes the peer later picks again; a take's step asks the take
  question first (as built), then the chips.
- **A made peer's marginalia**, after the chips. The box appears once a chip is picked, because
  its question names the track: "How does *Brother Aldric* serve you in Esteem?". It is required,
  with no suggestions and no reroll; in their place, grey placeholder text for the picked track,
  swapped when the pick changes:
  - Power: "Keeps the garrison loyal to you…"
  - Knowledge: "Reads every letter before it is sealed…"
  - Esteem: "Sings your praises at every feast…"
- **Say it is a marginalia.** Under the made peer's box and under every take's box (the take
  step doesn't say so today): "Adds 1 marginalia to *Lady Joan*." in the hint style the Titles
  step already uses.
- **The padlock line**, under the chips: on a take, "Only you see the track until round 3 ends."
  (the round's own number); on a make, add "The marginalia shows at once." The serving
  marginalia is not sealed yet (`prologue-seal-serving-marginalia.md`).
- **A taken peer gets no second marginalia**: the take's own one only.
- **The screens say "marginalia", never "note".**
- **A slot with no asset reads ALL**, after the dash, in place of ANY: on the tile, on the claim
  sheet's "Nothing to take" step, and in the code column. It scores on every track. ANY stays on a
  heart's slot only, where it means the track its holder will pick.
- **The log.** A claim's line names a gained peer and never its track. When a round ends, one
  line with the podium mark says where each peer gained in it serves. A slot with no asset now
  reads "alice gained no asset, and 11 on every track" (recorded), and the "gained ANY" wording
  goes. **Wording that is the builder's**, within what is recorded: the round-end line's exact
  text (it must name each peer, its holder and its track; a draft is "Round 2 is over. *Lady
  Joan* serves carol in Power. *Brother Aldric* serves dave in Esteem."), and the no-asset line's
  3-point variant, in the same shape as the 11 line. The PR shows both for the owner to see.

## The marginalia cap still holds

A made card asset takes a name only today, so the serving marginalia is a made peer's first,
and counts toward the 2/3/4 cap (`game/prologue_marginalia_cap.go`). A take writes one marginalia
as now. Nothing new can overflow the four.

## Hidden information

A peer's track is sealed until the end of the round it was picked in. The peer's holder sees their
own pick; once a round ends, every pick made in it is public. (A peer can only be taken in a later
round, so a taken peer's previous track is always already public.) Other players keep the card's
row and its face value while the track is sealed: the board's "+94 ANY" line needs both.

The track is a column on `player_cards`, and sqlc's JSON tag would carry it everywhere a raw row
goes. Two paths send raw rows today, and both must be gated:

- **`GET /prologue/cards`** (`GetPrologueCards`, `handler/prologue.go`, the
  `ListPlayerCardsByGame` rows): redact the track per viewer. The viewer's own cards keep it;
  another player's card keeps it only once the round it was picked in has ended.
- **The `prologue.choice_claimed` broadcast** (`model.PrologueChoiceClaimedPayload.Cards`,
  `[]dbgen.PlayerCard`, sent to everyone): strip the track from every row. The claimer learns
  their own pick from the HTTP claim reply, which today is built from the same `claim.Cards`, so
  the reply and the broadcast must be built separately. The claimer also receives their own
  broadcast: `claimApply.ts` must not let an echo without the track wipe the track the reply
  already set.

Nothing else may carry it before the round ends: the log, any other event, a dev read a player can
reach. Test the gate the way the secrets reads are tested: a second player's cards read and
received events before and after the round's last claim.

**Not gated, by the owner's choice:** a made peer's serving marginalia shows at once, like any
other marginalia, even though it may name the track. Don't seal it here; that is
`prologue-seal-serving-marginalia.md`, later.

## Where it lands

- **A new migration, 077** (not an in-place edit of 075 or 076, so a builder's private database
  needs no rebuild for this item):
  - the picked track on the heart card's row (`player_cards`), NULL for other suits;
    `player_cards.moved_round` already says which round it was picked in;
  - **whether a no-asset slot scored 11 or 3**, on `prologue_slot_anys`, written at claim time,
    when the route already knows it (it writes the chat line from it). Nothing else could rebuild
    it later: a take changes who holds the card.
- **The claim route** (`handler/prologue.go`, `ChoosePrologue`). A track for every heart slot,
  make or take, and a marginalia for every made heart, both checked in `planClaimSlots` before
  any write (400 when missing). The marginalia is written at position 1 after the make, its chat
  line the ordinary `marginalia.added` straight after the claim's line. A take overwrites the
  track. **An old tab:** a claim with a heart slot whose body has no tracks field at all came
  from a client before this item, so answer it with the existing 409 `reloadToClaimMessage` (as
  for a missing `expected_outcomes`), not a bare 400. A body that has the field but leaves a
  heart out is a client bug: 400. **Two at once:** the game lock and the
  `expected_outcomes` 409 already cover two players claiming the same peer; nothing new is
  needed, since the checks run before any write.
- **The reads and events:** `GetPrologueCards` and the claim's broadcast and reply (see Hidden
  information), `model/ws.go`, `db/queries/prologue.sql`, `frontend/src/lib/api/types.ts`, and
  `frontend/src/lib/prologue/claimApply.ts`. The claimer's own track reaches the view through
  `claimApply.ts` merging the reply's rows into the cards the view already holds, so
  `PrologueView.svelte` needs no edit. (The sheets read carries no hands.)
- **The round-end line:** posted inside the transaction of a round's last claim (all three
  rounds). A heart with no track (a game parked across the deploy, see below) gets no line.
- **Hearts with no track at the real deploy.** #414 deploys as a whole, so a production game
  parked mid-choosing will hold hearts made before this item, with a NULL track. This item skips
  them in the round-end line and never errors on them; `prologue-points-ranking.md` decides how
  they score.
- **The claim sheet:** `frontend/src/lib/prologue/claimSheet.svelte.ts` (the logic: track and
  marginalia state per heart slot, `takeNeedsNote`/`take_notes` beside them), `claimSteps.ts`
  (a peer step is complete only with a track, and a made one with its marginalia),
  `frontend/src/lib/components/phases/ClaimChoiceModal.svelte` (the chips, the box, the hints,
  the padlock line), `frontend/src/lib/api/prologue.ts`.
- **ALL:** an `ALL_CODE` beside `ANY_CODE` in `frontend/src/lib/prologue/choosing.ts`, used by
  `frontend/src/lib/components/phases/prologue/TileSlot.svelte` and the claim sheet's code column;
  `prologueScreens.test.ts` and `frontend/tests/e2e/prologue_slots.spec.ts` pin the old word.
- **Until `prologue-points-ranking.md` lands,** the declare steps still spend hearts as ANY, so a
  heart has a track and is still spent at the end. That is expected on the stacked branch.

## Done when

- A claim with a heart is refused without a track, and a make without its marginalia.
- A second player's cards read and received events carry no track for another player's peer
  gained this round, and the cards read carries it once the round ends (integration test). The
  claimer's own track survives their own broadcast echo (unit test on `claimApply.ts`).
- An old tab's claim with a heart and no track gets the reload 409.
- Each no-asset slot records whether it scored 11 or 3.
- The round-end line lists every peer gained in the round, and claim lines name no track.
- The claim sheet tests cover: no box before a pick, the placeholder following the pick, Claim
  disabled until track and marginalia are in, a two-heart tile (two peer steps), a take.
- `make check-fast`, the handler integration suite, and the Prologue e2e specs pass.

## Screens to shoot at 375px

- A made peer's step before a pick, and with Esteem picked (the placeholder).
- A take of a peer: the take question with its new hint, then the chips.
- A two-heart tile (By the Seaside or A Place Far Away): both peer steps.
- The log after a claim with a peer, and after the round's last claim (the reveal line).
- The no-asset chat line, and a tile with an ALL slot.
