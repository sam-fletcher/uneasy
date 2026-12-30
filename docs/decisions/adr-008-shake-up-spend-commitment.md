# ADR-008: Shake-Up spend commitment ("pay or abandon") and consolidated endgame rulings

**Status:** Accepted
**Date:** 2026-07-12

> **Implementation status (2026-07-12):** §§1–2 (the commitment ruling) are
> **DONE** — migration 049 (`abandoned_at` + the updated open-spend index/
> query), the adjust-time cost-floor guard (409 at running cost 1),
> `ShakeUpCommit`'s pay/abandon branch (server-authoritative affordability,
> no refunds, effect applied only on pay), the `shake_up.abandoned` log post
> + WS event, and the `ShakeUpView.svelte` Pay/Abandon UI (with the
> aria-disabled reduce-cost button) are all live. Turn order/category
> advance correctly past an abandoned spend (verified in
> `handler/shake_up_pay_abandon_integration_test.go` and live in the
> browser). §4's consolidated rulings are all implemented as of the July
> 2026 Shake-Up overhaul (`adr/archive/SHAKEUP_OVERHAUL_PLAN.md`, all 5 sessions
> complete).

> **Amended 2026-12-03 (owner, design board r21): reacting is sealed rounds.**
> Built in #281. It changes §1,
> §2's gate and §4 ruling 5; the rest stands.
>
> - **§4 ruling 5 is replaced.** Reactors no longer adjust one token at a time
>   with every adjustment clearing every pass. Each round, every other player
>   holding tokens in the act picks once, unseen (raise by n, lower by n,
>   counteract up to n, or let it stand), and the picks are revealed together.
>   Another round opens only if tokens were spent on both sides in that round;
>   otherwise the gate closes and the cost is fixed. Termination: every round
>   that continues burned tokens on both sides.
> - **§1's floor is no longer refused.** Pressing − below 0 extra turns the
>   rest into a **counteract** against raises. Pressing + past **CAN'T
>   AFFORD** (the first extra the spender can't pay: their remaining pool +
>   1, fixed for the spend) turns the rest into a counteract against lowers,
>   the same thing in the other direction. The cost still never falls below 1.
> - **Resolving a round, in three order-free steps:** add up every raise and
>   lower made (a raise and a lower cancel, both spent); stop at 0 and at
>   CAN'T AFFORD; then counteracts answer what's left, only those against the
>   total's direction, so a counteract never answers a counteract. The cap
>   comes before the counteracts (owner, 2026-12-03), so a counteract is never
>   spent against tokens the cap stopped anyway.
> - **§1's "never refunded" still holds,** because a sealed pick spends only
>   the tokens that took effect; the rest were never spent. When a side
>   offered more than took effect, the tokens spent are taken evenly from
>   everyone on it (nobody past their commitment), and any remainder, at most
>   1 more each, from whoever committed the most of the over-offered kind,
>   then whoever has the most pips remaining, then whoever ranks highest in
>   the act. The log explains unspent tokens only when it happens.
> - **§2 is unchanged** after the last round: pay or abandon, forced abandon
>   at CAN'T AFFORD. The log has one line per round, and says "round" only if a
>   second one opens.
> - Rejected: a held lower shown to everyone (needs a refund, and deters
>   raising for free); one sealed shot with no answer (lowering degenerate
>   either way); a standing answer that fires mid-window (a round trip per
>   raise). The rulings file's "Shake-Up" section has the short form; the
>   decisions file's "Reacting to a Shake-Up spend" has the screen.

## Context

The Shake-Up is the endgame: three categories (esteem → knowledge → power),
each with a step-1 dice roll that grants tokens and a step-2 auction where
players take turns, in reverse rank order, spending those tokens on the
category's four options. The primary text for step 2 (`SHAKEUP_RULES.md`):

> Players take turns spending the tokens they earned in step 1 to choose one
> option from the list below that corresponds to the current category. Each
> option costs one token. Other players may spend any number of their own
> tokens to adjust the cost by one in either direction. Once you commit to
> spending a token, you must spend it regardless of how the situation or cost
> of an option changes. Loop the turn order until everybody is out of tokens.

This text is ambiguous on the load-bearing question: **what does "commit"
bind the chooser to?** The implementation as of this ADR reads it as "the
purchase always completes": at commit it charges the chooser the adjusted
cost but silently caps the charge at whatever they have left, then applies
the effect unconditionally (`handler/shake_up.go`, `ShakeUpCommit` —
`extra := min(int(adjTotal), int(player.ShakeUpTokens))`). That produces two
defects:

1. **A chooser who can afford a raise is forced to pay it.** They committed
   one token at announce; the increase was imposed on them afterwards with no
   say.
2. **A chooser who cannot afford the final cost gets a discount.** The charge
   caps at their pool but the benefit lands anyway — so a broke player is
   *immune* to raises, which makes raising against poor players strictly
   wasted and hands the poorest players the cheapest endgame.

Two pieces of the primary text point the way out:

- The binding sentence is written **per token**: "once you commit to spending
  **a token**, you must spend **it**." It binds each token actually
  committed; it does not say "you must complete the purchase at any price."
- The phase's own framing text anticipates failed auctions: *"even those
  times when everybody spends a whole lot of tokens for nothing to happen."*
  Tokens burned with no effect is an intended outcome, not a rules hole.

Like ADR-007, this ADR is a custom ruling layered on ambiguous primary text.
It is the source of truth for Shake-Up rulings; the settled rulings from
`adr/archive/SHAKEUP_OVERHAUL_PLAN.md` §1 are restated in §4 so nothing lives only in
a planning doc.

## Decision

### 1. Commitment binds exactly the tokens actually committed — absolutely

Every token placed into an open spend is burned the moment it is committed
and is **never refunded**, regardless of how the spend resolves:

- The chooser's announce commits **one token** (the base cost), deducted at
  announce time. That token is gone even if the spend later fails.
- Each adjustment (up **or** down) commits one of the adjuster's tokens,
  deducted at adjustment time. Gone even if the spend fails, and even if the
  adjustment ends up mattering not at all.

This is the symmetric, per-token reading of "once you commit to spending a
token, you must spend it regardless of how the situation or cost of an
option changes": the sentence stops you from *recovering* a committed token
when things change — in either direction. Consequently there are no refunds,
and **the cost can never drop below 1** (a change from current behavior,
which floors the cost at 0 and refunds the base token). Down-adjustments
exist to *counter raises*, not to gift tokens — a cost below the base would
only ever mean a refund, which §1 forbids. This kills a token-transfer side
channel and simplifies the money flow to burn-only.

The floor is enforced at adjust time, not just at resolution: a
down-adjustment while the running cost is 1 is **rejected server-side**, and
the UI must **disable the "reduce cost" button whenever the running cost
equals 1 and communicate why** (e.g. "the cost can't go below 1 token").
Since it's a burned token with zero effect either way, letting a player
press it would be a pure footgun. Disabled-but-explainable follows the Make
Demands pattern: render the control `aria-disabled` rather than dead, so a
tap (mobile-first) still surfaces the reason.

### 2. Resolution: pay or abandon

When the reaction gate closes (every other token-holding player has passed —
overhaul ruling 5, unchanged), the final cost is
`base_cost + sum(adjustments)` — always ≥ 1, since §1's floor rejects any
adjustment that would take the running cost below 1 — and the chooser's
**additional** owed amount is `extra = final_cost − base_cost ≥ 0`.
Resolution branches:

- **`extra == 0`** (cost unchanged or net-lowered): the purchase completes
  automatically, exactly as today. The chooser may **not** back out — nothing
  beyond what they already committed to has happened, and "must spend it"
  forbids regret-based withdrawal.
- **`extra > 0` and affordable** (`extra ≤` chooser's remaining pool): the
  chooser chooses, explicitly, one of:
  - **Pay** — burn `extra` more tokens; the effect applies; the spend
    commits at `final_cost`.
  - **Abandon** — no further charge; **the effect does not apply**; the
    spend closes in a terminal *abandoned* state. The base token and every
    adjuster token stay burned (§1).
- **`extra >` chooser's remaining pool** (unaffordable): **forced
  abandonment** — the only resolution offered. Same consequences as a
  voluntary abandon: base token lost, no benefit, no partial charge beyond
  the base. The chooser is never drained below what they agreed to.

In all cases the announce consumed the chooser's turn: after a commit *or*
an abandon, the loop advances to the next actor in reverse-rank order as
usual. An abandoned spend emits its own chat-log post (rules-fidelity: every
mechanical outcome, including "nothing happened", is reconstructable from
the log) and its own WS event.

Affordability and the pay/abandon branch are computed **server-side** at
resolution time; the client expresses intent only (per the
sub-flow-server-authoritative principle). A "pay" request that is actually
unaffordable is rejected, not capped.

### 3. Why this reading

Goals: balanced, strategic, free of perverse incentives, streamlined for
digital play.

- **Raising becomes a priced denial/bluffing tool.** A raiser burns real
  tokens to *threaten* the purchase; whether it works depends on the
  chooser's private willingness to pay. The chooser's downside is capped at
  the one token they consented to. Compare the readings we rejected:
  - *Cap-and-complete (current code):* broke choosers get discounts; raising
    against them is pure waste. Rejected outright.
  - *Forced-if-affordable:* raises become a 1:1 coalition drain a rich
    player cannot decline, and the chooser pays amounts they never agreed
    to. Textually defensible but more punishing, more swingy, and it keeps
    the consent problem.
- **Last-token announces become a real gamble** — an enemy can deny you for
  one token. Token pools are public, so this is an informed risk, and it
  creates genuine endgame tension rather than a perverse incentive.
- **Bait announces are self-correcting.** A chooser could announce hoping to
  bait raises and then abandon (costing raisers more than the chooser's 1) —
  but raisers are never obligated to raise, and against a suspected bait the
  correct play is to pass, which costs them nothing.
- **Termination is strengthened.** Every spend cycle burns at least the base
  token (now never refunded) plus one token per adjustment, so each auction
  category still provably drains to zero and the "loop until everybody is
  out of tokens" step always ends. (This preserves — and tightens — the
  termination argument from the overhaul's Session 2.)
- **Streamlined:** one extra decision point, and only in the raised case;
  everything else auto-resolves exactly as today.

### 4. Consolidated prior rulings (all implemented)

Settled during the July 2026 overhaul (`adr/archive/SHAKEUP_OVERHAUL_PLAN.md` §1)
and the June 2026 audit; restated here so this ADR is the single source of
truth. Do not re-litigate.

**Rolls (step 1)**

1. Token gain per roll = the count of **distinct faces** among uncancelled
   dice (1–6), not the sum.
2. Rolling is **sequential in reverse rank order** of the current category,
   same as spending; later (higher-status) rollers see earlier results.
3. **Banked dice are not spendable** on Shake-Up rolls — assets only. Banked
   dice expire when the Main Event ends.
4. **Leverage persists across categories** — only the phase-start refresh
   un-leverages assets. Spend-now-or-save-it is core finale strategy.

**Auction (step 2)**

5. **Reaction gate:** after an announce, every *other* player holding ≥1
   token must adjust or explicitly pass before resolution unlocks. Any
   adjustment resets **all** passes — including the adjuster's own.
6. "Collect your tokens from the plan preparation sheets" is physical
   housekeeping, not a carried-over budget; spendable tokens come only from
   step-1 rolls.
7. Take/break options **may target main-character peers** — no
   MC-replacement gate runs during shake_up (the game is ending).
8. **Takes cannot target your own assets**; breaks may target any owner's
   asset, including your own.
9. "Break" tears **one chosen marginalia** via the canonical break path
   (secret reveal, log post, destroy-if-last) — never a whole-asset destroy.
10. "Claim a new title" stamps a marginalia-only title on one of the
    claimer's own peers, in a free marginalia slot or, when all four are full, onto one of its marginalia that the spender picks and rewrites
    when the cost is settled (owner, 2026-12-15, RULINGS, Shake-Up);
    game-wide title uniqueness across all claim sites;
    a monarch claim trips `throne_established` (ADR-007).
11. **Architecture:** the Shake-Up is its own phase with relational state
    (`shake_up_spends`, `shake_up_cost_adjustments`,
    `players.shake_up_tokens`), not a 13th plan type. It reuses surfaces:
    PublicRecord pseudo-row 14, the dice-roll stage machine + DiceRollPanel,
    the shared Buffet, chat banners.

## Consequences

**Positive**
- Both defects close: no forced payment beyond consent, no
  benefit-at-a-discount for broke choosers.
- Raising the cost becomes a meaningful, priced strategic move against any
  chooser, rich or poor.
- The money flow becomes burn-only (no refund path), simplifying both the
  code and the termination argument.

**Negative / risks**
- A behavior change to a shipped phase: `shake_up_spends` needs a terminal
  **abandoned** state distinct from "open" and "committed". Today "open" is
  `committed_at IS NULL` — the partial index
  (`shake_up_spends_open_idx`) and `GetOpenShakeUpSpend` key off it, so an
  abandoned spend must not read as open or it wedges the auction.
- The cost floor moves from 0-with-refund to a hard 1 enforced at adjust
  time (§1) — a second, subtler behavior change; the overhaul's Session-2
  tests around cost floors need revisiting.
- New UI state on the open-spend panel (Pay N / Abandon, forced-abandon
  message), mobile-first with ≥44px targets; `waitingOn` still names the
  spender once `commit_ready`, unchanged.

**Current-code divergence — resolved 2026-07-12**
- `ShakeUpCommit` (`handler/shake_up.go`): the `min(adjTotal, tokens)` cap and
  negative-delta refund are gone; it now branches pay/abandon on
  server-computed affordability (client sends intent, server stays
  authoritative — a "pay" it can't afford is rejected, not capped) and
  applies the effect only on pay.
- `ShakeUpAdjust`: rejects (409) a −1 adjustment while the running cost is 1;
  `ShakeUpView.svelte`'s reduce button is `aria-disabled` at that point, with
  the reason shown on tap (Make Demands pattern).
- Migration 049 adds `shake_up_spends.abandoned_at`; `shake_up_spends_open_idx`
  and `GetOpenShakeUpSpend` now require `abandoned_at IS NULL` too, and
  `GetLastResolvedShakeUpSpend` (replacing `GetLastCommittedShakeUpSpend`)
  treats committed-or-abandoned as "consumed a turn" for turn-order
  derivation.
- `shake_up.abandoned` log post (`EmitShakeUpAbandoned`) + `EventShakeUpSpendAbandoned`
  WS event, handled by the frontend's `routes/table/[id]/ws/endgame.ts`.
- Integration tests added in `handler/shake_up_pay_abandon_integration_test.go`:
  affordable-pay, affordable-abandon, forced-abandon, no-abandon-when-extra-
  is-0, the adjust-time floor guard, and turn/category advance past an
  abandoned spend. The overhaul's Session-2 floor/refund-era tests in
  `shake_up_reaction_gate_integration_test.go` were updated in place (a raise
  now needs an explicit `pay` intent to commit; a `-1` at cost 1 is no longer
  exercised there since it 409s).

## Related

- `adr/archive/SHAKEUP_OVERHAUL_PLAN.md` — the overhaul this ADR consolidates
  rulings from (its §1 remains accurate; this ADR supersedes it as the
  rulings source of truth).
- ADR-007 — the previous custom-ruling-on-ambiguous-text ADR; "Claim a new
  title" wiring.
- `SHAKEUP_RULES.md` — the primary text.
- Note: the June 2026 Shake-Up audit was never written up as a file; its findings
  live in the fixes and tests themselves.
