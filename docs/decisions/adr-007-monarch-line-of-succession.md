# ADR-007: The Monarch role and line of succession

**Status:** Accepted
**Date:** 2026-06-27 (accepted 2026-06-28)

> **Implementation status (2026-06-28):** Phases A, B, C, and D are all complete
> and verified. The final gap — Shake Up "Claim a new title" — was reworked and
> verified in-browser (the crown lights up live on the claimer's peer with no
> refresh); the related Shake Up "break asset" bug was already fixed (migration
> 036). The succession order in §4 has been ruled (no longer a proposal); see the
> Open question section.

## Context

Propose Decree's rules give a specific player primacy in the council:

> Pre-roll: "**The monarch** and players above you on the power track may each be
> present."
> Pre-roll: "**The monarch** **or** the player who is highest on the power track
> among those present will be the signatory."

The current implementation has no concept of "the monarch." It fakes it by
treating **power rank 1** as the monarch (found by the June 2026 Propose Decree
audit). That is wrong: power rank drifts during play and
is recomputed per player count, whereas "the monarch" is a **fictional role**
established in the Prologue (the "The Monarch" title) and inherited through a line
of succession. A monarch who has fallen down the power track should still be
auto-seated and still sign; a table where nobody claimed the monarchy should have
*no* monarch at all (signatory falls back to power rank).

This ADR defines the monarch role as durable, computed game state and wires
Propose Decree to it. It supersedes the "rank 1 == monarch" shortcut.

### Terminology (deliberate)

The rulebook is loose about player vs. character. We pin two terms:

- **monarch** — the *asset*: the title-bearing peer (the in-fiction figure).
- **monarchOwner** — the *player* who currently controls that asset (the
  mechanical signatory). In code: `monarchOwnerID`.

Stealing the monarch asset changes the **monarchOwner** (allegiance shifts) but
not the asset's fictional role. Tearing the title marginalia (or destroying the
asset) ends that asset's claim and triggers **succession**.

### How titles work today (and the redundancy we remove)

Claiming a title box in the Prologue (`ChoosePrologue`,
`handler/prologue.go`) currently creates **two** things for one concept:

1. A player-named **artifact** asset (`asset_text`), and
2. A freeform **marginalia on the main character** (`marginalia_text`,
   `addTitleMarginalium`).

Both default to the *same* `[choice.name]` placeholder in the claim modal
(`ClaimChoiceModal.svelte` seeds `assetText`, `marginaliaText`, and
`lawOrRumorText` to `[${choice.name}]`), so an unedited claim persists literal
`[The Monarch]` as both the artifact name and the marginalia. The rulebook is
clear about the split: the role is "your main character's role at court… update
your name and **marginalia**," while the artifact merely "represents your chosen
title **in some way**" — i.e. a symbol (a crown, a signet), not the role itself.

So: the **role lives on the marginalia**; the artifact stays a plain symbolic
asset with no mechanical meaning.

## Decision

### 1. `title` is a structured attribute on a marginalia

Add a nullable `title` column to the `marginalia` table holding a stable title
id (`monarch`, `true_heir`, `favored_heir`, …) when the marginalia embodies a
claimed title. The marginalia **text** stays the player's freeform flavor; the
`title` field is the canonical role and is **immutable after claim** — it must
*not* be settable through the marginalia text-Update path, or players could
relabel an ordinary note into a title.

This ties the role into the existing break/tear mechanics for free: losing the
title and tearing its marginalia become the same event.

### 2. The throne must be established (the load-bearing gate)

A game-level flag `throne_established` is set true the first time a `monarch`
title is claimed — in the **Prologue** *or* via Shake Up's "Claim a new title"
option (`SHAKEUP_RULES.md`, Power category). It is stored, not inferred from a
marginalia row (which a later destroy could erase), and it never flips back.

The gate is what makes succession mean something:

- **No monarch ever claimed** → no monarch role exists for the whole game. A lone
  True Heir is a powerless pretender; succession UI is hidden; Propose Decree
  uses the power-rank fallback. (This matches the design intent: a table that
  ignored the monarchy keeps it off-screen.)
- **Monarch claimed then deposed/killed** → the line of succession genuinely
  ascends.

### 3. The current monarch is computed, never stored

```
currentMonarch(game):
  if not throne_established: return none
  candidates = marginalia where title in SUCCESSION_ORDER
                                and not is_torn
                                and asset not is_destroyed
  if none: return none           # interregnum (throne vacant; falls back to power)
  pick the candidate whose title is earliest in SUCCESSION_ORDER
  return { monarchAssetID: m.asset_id, monarchOwnerID: asset.owner_id }
```

Inheritance falls out for free: tear the monarch's title marginalia (or destroy
its asset) and the next computation returns the next heir. No succession events,
no mutation, no stale pointer. **Filtering `is_destroyed` is required** — direct
`DestroyAsset` paths (see Consequences) can remove an asset while its title
marginalia is still `is_torn = false`.

### 4. Succession order (RULED 2026-06-28)

Throne-line titles, earliest = highest claim. This is the order the table ruled
and the one implemented in `game.SuccessionOrder` (`game/succession.go`):

1. The Monarch
2. The True Heir  — "by law, you shall inherit"
3. The Favored Heir — "favored to inherit by the current monarch"
4. The Claimant — "legitimate claim… on the outside looking in"
5. The Consort — "legal spouse… greater ambition"
6. The General — "the line has collapsed; the military takes over"

Not in the line (no claim to *this* realm's throne): Visiting Royal (a foreign
crown), Absolver, Heretic, Paramour, Lawyer, Spymaster.

**Hoarding is allowed.** One player may claim several throne-line titles on one
character (the Prologue caps total picks, not per-sheet). They become hard to
depose (an enemy must tear several title marginalia). This is intended; the
social contract between players governs it, not a code limit.

### 5. Propose Decree wiring

Replace the power-rank fakery:

- **Auto-seat:** the monarchOwner is auto-seated in every council regardless of
  power rank (alongside players ranked above the preparer), if a current monarch
  exists.
- **Signatory:** the monarchOwner if a current monarch exists, else the
  highest-power member present (the rules' "or"). This faithfully implements
  "the monarch *or* the highest on the power track among those present."
- Lower-power monarch now correctly signs; a table with no throne uses pure
  power rank, unchanged from the post-audit behavior.

### 6. Take vs. tear semantics

- **Take** the monarch asset → `monarchOwner` becomes the taker (the asset's
  fiction is unchanged; allegiance shifts). They become the signatory.
- **Tear** the title marginalia, or **destroy** the asset → that claim ends;
  succession recomputes. We keep "breaker chooses which marginalia," so the
  title is a legitimate hostile target (a rival heir can depose by tearing it).
  No change to how breaking works.
- **MC swap** does *not* abdicate: swapping tears one marginalia (owner's choice)
  and only destroys the old MC if that was its last one
  (`assets_main_character.go`). The demoted peer stays in the retinue bearing the
  untorn title, so the monarchOwner keeps the crown through retinue reshuffles —
  which is why the title is *not* bound to the main character (the Prologue's MC
  placement is initialization, not an invariant).

### 7. Prologue / Shake Up title consolidation + placeholder cleanup

- Stamp the `title` on the marginalia at claim time (Prologue **and** Shake Up
  "Claim a new title").
- The artifact stays a plain symbolic asset (keep creating it; it carries no
  `title`).
- Remove the bracket **default values** in `ClaimChoiceModal.svelte` (and the
  extra-peer default in `PrologueView.svelte`). Replace with non-submitting
  `placeholder` hints so required fields force a real, authored name. Keep the
  optional suggestion pickers. (This is the Prologue half of the parked
  default-names cleanup; the plan-asset placeholders remain parked.)

### 8. Crown UI

- A **crown marker** flags throne-line titles in the Prologue picker and on the
  marginalia/asset card.
- A **sequence number** reflects the *live* line among titles actually in play
  (computed post-Prologue). The **current monarch** renders distinct (filled
  crown / accent); heirs show outline crowns numbered by succession distance.
  When the monarch is deposed, the #1 heir's crown fills — a visible beat.
- In the Prologue picker, show the *predefined* ordinal (so players grasp the
  pecking order while choosing), not a live number (picks are still happening).
- Mobile-first (`feedback_mobile_first`): a number *inside* a small crown is
  hard to read at thumb size — put the number adjacent, or behind a tap/tooltip.
- When `throne_established` is false, **none** of this renders.

## Consequences

**Positive**
- Propose Decree becomes rules-faithful: a low-power monarch signs; a throneless
  table uses power rank.
- Succession is emergent and computed; no bespoke succession bookkeeping.
- The crown becomes a meaningful, contestable target; heir archetypes gain teeth.
- Removes the Prologue artifact/marginalia redundancy and the `[…]` placeholder
  confusion.

**Negative / risks**
- New schema (`marginalia.title`, `games.throne_established`) and a migration.
- A small but real computation that must consistently filter both `is_torn`
  marginalia and `is_destroyed` assets — get this wrong and you crown a ghost.
- Titles are claimable in two places (Prologue, Shake Up); both must stamp
  `title` and trip the gate. Easy to implement one and forget the other.

**Related bug (FIXED — migration 036)**
- `shakeUpBreakAsset` (`handler/shake_up.go`) once implemented "Break a … asset"
  as a full `DestroyAsset` instead of tearing one marginalia. It now tears a
  single chosen marginalia via the canonical `breakMarginalia` (secret-reveal +
  `marginalia.torn` log + owner prompt + destroy-if-last), removing one source of
  the "destroyed but un-torn title" hazard §3 guards against.

## Implementation plan (phased; intended for fresh sessions)

Each phase is independently shippable with tests.

**Phase A — schema & lookup** — ✅ DONE
- Migration: add `marginalia.title TEXT NULL`; add
  `games.throne_established BOOLEAN NOT NULL DEFAULT FALSE`. Run `make sqlc`.
- `SUCCESSION_ORDER` constant (the predefined list) in `game/`.
- `currentMonarch(ctx, q, gameID)` helper returning `(monarchAssetID,
  monarchOwnerID, ok, err)` with the gate + `is_torn`/`is_destroyed` filters.
- Unit tests for the computation (gate off, gate on, deposition cascade,
  interregnum, destroyed-but-untorn exclusion, hoarding).

**Phase B — title claims** — ✅ DONE (Prologue + Shake Up)
- Prologue: stamp `title` on the claim marginalia; set `throne_established` when
  a `monarch` title is claimed. Drop the redundant artifact role (artifact stays,
  no `title`). Reject `title` edits via the marginalia Update path. — ✅ DONE.
  Also covers the ≤3-player **extra-peer** claim path (`insertExtraPeerWithTitle`,
  `prologue_ranking.go`), an easy-to-miss third Prologue claim site.
- Shake Up "Claim a new title": share the same title-stamping + gate path.
  — ✅ DONE (2026-06-28). `shakeUpClaimTitle` now stamps a **marginalia-only**
  title (no artifact, no playing cards) onto one of the claimer's own **peers**
  with a free marginalia slot, through the shared `CreateTitleMarginalia` +
  `EstablishThrone` path (**amended 2026-12-15, owner:** a peer whose four slots are full takes it too, onto one of its intact untitled marginalia, which the
  spender rewrites; `SetMarginaliaTitle` sets the words and the title together, and
  is the one other way a title lands: still not through the text-Update path,
  RULINGS, Shake-Up); it trips `throne_established` iff the title is `monarch`.
  Title choice + flavor ride on new `shake_up_spends.target_title_id` /
  `title_flavor` columns (migration 038). Uniqueness is game-wide across ALL claim
  sites — `ListClaimedTitleIDsByGame` counts Prologue, extra-peer, and prior
  Shake-Up claims, torn or destroyed included. `GetShakeUp` returns the unclaimed
  titles (`claimable_titles`) for a picker in `ShakeUpView.svelte`. On commit it
  broadcasts `marginalia.added`, so `establishThroneIfMonarch` + `computeCrowns`
  light the crown live (verified in-browser: a Shake-Up monarch claim renders the
  "Reigning monarch" crown on the claimer's peer with no refresh). Tests:
  `TestShakeUpEffect_ClaimTitle_*` in `shake_up_effects_integration_test.go`.
- Remove bracket default values; add placeholder hints. — ✅ DONE.

**Phase C — Propose Decree wiring** — ✅ DONE
- `pdAutoSeatCouncil`: also seat the monarchOwner (any power rank) when a current
  monarch exists.
- Signatory selection: monarchOwner-if-exists else highest-power present.
- Update/extend the Propose Decree integration tests (low-power monarch signs;
  throneless table falls back to power; deposed-mid-resolution edge if feasible).

**Phase D — Crown UI** — ✅ DONE (2026-06-28)
- Crown markers + live succession numbering; current-vs-heir styling; hidden when
  no throne; mobile-legible.
- Implemented frontend-only (no backend/protocol change): succession is computed
  client-side in the pure `frontend/src/lib/assets/succession.ts` (`computeCrowns`,
  unit-tested), delivered to the marginalia surfaces via `successionContext.ts`
  (mirrors the secret-counts seam), and rendered by the reusable `CrownGlyph`
  component in three places — the asset picker cards (`AssetCardSelectable`), the
  Retinue tiles (`RetinueView`), and the Prologue picker (`PrologueView`).
- Design rulings layered on §8 (with the user): no ordinals in the Prologue
  picker (heir crowns appear only once a Monarch is claimed); the **General**
  never shows a *successor* crown but does show the monarch crown once it actually
  reigns (an evocative "seizes the throne" reveal); play surfaces show successor
  ordinals. Crown icons sit **after** the marginalia text, vertically centred on
  it. The crown is the first icon ever placed on a marginalia.
- Live `throne_established` flip: the backend emits no game-state event when the
  throne is established, so the table page (`ws/assets.ts`) flips it on seeing a `monarch`-title
  marginalia arrive; the Prologue heir-crown gate also derives "monarch claimed"
  from its own live-reloaded claims so it never needs a refresh.

## Open question — RESOLVED (2026-06-28)

- ~~**Confirm the succession order** in §4 (especially Consort/Paramour placement
  and which titles are excluded from the line).~~ **Ruled by the table:** the
  order is exactly as listed in §4 — monarch → true_heir → favored_heir →
  claimant → consort → general — with paramour, absolver, heretic, visiting_royal,
  lawyer, and spymaster excluded from the line. This is what
  `game.SuccessionOrder` implements.

## Related

- ADR-006 — read-only display tiers (the crown UI should follow the same
  show-rich-state-to-all principle).
- Parked: plan-created asset placeholder names (`[Resource produced by the new
  law]`, etc.) — separate from the Prologue placeholder cleanup here.
