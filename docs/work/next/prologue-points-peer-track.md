---
title: "Prologue points 1: a peer's track and its marginalia on the claim sheet; ALL on a slot with no asset"
order: 101
---

Part of the points design that replaces the ANY bidding (owner, 2026-12-10; the Prologue
points design board, private DECISIONS "Simultaneous Prologue rounds" › "Points replace ANY:
the screens", and RULINGS › Prologue). Read both before starting. **Can run in parallel with
`prologue-points-tiles.md`**: this item owns `TileSlot.svelte`, `choosing.ts` and the claim sheet;
that one owns `PrologueView.svelte`. `prologue-points-ranking.md` comes after both.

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
  line with the podium mark says where each peer gained in it serves: "Round 2 is over. *Lady
  Joan* serves carol in Power. *Brother Aldric* serves dave in Esteem." A slot with no asset now
  reads "alice gained no asset, and 11 on every track" (3 when the claimer already held the
  card); the "gained ANY" wording goes.

## The marginalia cap still holds

A made card asset takes a name only today, so the serving marginalia is a made peer's first,
and counts toward the 2/3/4 cap (`game/prologue_marginalia_cap.go`). A take writes one marginalia
as now. Nothing new can overflow the four.

## Hidden information

A peer's track is sealed until the end of the round it was picked in. The server must never send
another player's pick before then: not in the sheets read, the claim reply, any WebSocket event,
the log, or a dev read a player can reach. The peer's holder sees their own pick. Once a round
ends, every pick made in it is public. (A peer can only be taken in a later round, so a taken
peer's previous track is always already public.) Test the gate the way the secrets reads are
tested: a second player's read before and after the round's last claim.

## Where it lands

- **A migration** (the next free number; 076 is the latest on the branch): the picked track on the heart card's row (`player_cards`), NULL for other
  suits. `player_cards.moved_round` already says which round it was picked in.
- **The claim route** (`handler/prologue.go`, `ChoosePrologue`): a track for every heart slot,
  make or take (400 without), and a marginalia for every made heart (400 without), written at
  position 1 after the make, its chat line the ordinary `marginalia.added` straight after the
  claim's line. A take overwrites the track.
- **The reads and events:** the sheets read and `frontend/src/lib/prologue/sheetsRead.ts`, the
  claim reply and `claimApply.ts`, `db/queries/prologue.sql`.
- **The round-end line:** posted inside the transaction of a round's last claim (all three
  rounds).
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
- A second player's sheets read and events carry no track for another player's peer gained this
  round, and carry it once the round ends (integration test).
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
