# ADR-006: Read-only display tiers for shared game state

**Status:** Accepted
**Date:** 2026-06-21

## Context

Uneasy is asynchronous and multiplayer: at any moment, most players at a table
are *watching* rather than acting. A recurring design question is how much a
non-acting player should see of what the acting player is doing — during plan
preparation, during plan resolution, during scene setup, and so on.

The overarching goal is to show **as much consistent, rich read-only material
throughout the app as is reasonable** — a watching player should be able to
follow the substance of what's happening (the actual law being amended, the
asset being broken, the question being asked), not just a "Mara is resolving…"
line. We want this to be applied uniformly, not reinvented per plan, and we want
the underlying mechanisms named so we stop re-investigating them.

Investigation of the existing code found two distinct mechanisms already in use
for read-only sharing. They are complementary, not alternatives, and serve
different needs.

## Decision

We recognise **two tiers** of read-only display and choose the appropriate one
(or both) deliberately for each feature.

### Tier 1 — Committed state (persisted, authoritative)

The substantive evolving state of a resolution is persisted in the plan's
`resolution_data` (a JSON column) and rendered **read-only to every viewer**,
live-updating as each actor commits a step. Only the interactive controls are
gated to the current actor; the *content/result* is shown to all.

> **Amendment (2026-07-26, revised 2026-11-07).** "Every viewer" is the default.
> A per-viewer mask for Clandestinely Liaise's holder pick was added here in July,
> then removed: principle 5 (2026-11-01) made that pick public. Reach for a mask
> only when a field is genuinely secret, and prefer the Secret table for anything
> hidden by design.

- **Survives refresh**, is server-authoritative, and reconstructable from logs.
- **Examples:** Propose Decree (the live law text + addendum, "reflects
  amendments so far"), Propose Duel (`duel/BoutsPhase` stake/bout tracker),
  Make War (`war/WarStatus`, `CostOfBattle`, `SurrenderClaims`).
- **Mechanism:** append specifics to `resolution_data` in the handler; the panel
  derives them via `parseResolutionData` and renders a read-only block for all
  viewers, with the picker/form shown only to the actor.
- **When to use:** the choice that *was made* — anything that must persist, be
  authoritative, or be visible after the actor moves on.

A plan that only stores a `*_done` counter (and pushes specifics solely to the
chat log) is a **Tier-1 gap**: the panel has nothing substantive to render, so
it collapses to a bare count summary when a step commits. Buffet-style plans
(Seek Answers, Chronicle Histories, Spread Rumors) historically had this gap.

### Tier 2 — Live draft (ephemeral, uncommitted)

The acting player's *in-progress, not-yet-committed* selections are broadcast as
an **ephemeral UI hint** — fanned out over the WebSocket, never persisted, never
validated. Read-only viewers see the selection being *considered* before the
final choice is made.

- **Does not survive refresh**, carries no authority — it is purely a hint.
- **Examples:** plan preparation (the 4×3 plan grid mirrors the focus player's
  highlighted card *and* their in-flight field values), scene setup.
- **Mechanism (prep flow, the template):**
  - `PlanContext.emitPrepDraft(prep)` → `PlanPanel` stamps `plan_type` →
    dispatches `uneasy:prepare_plan_draft` (debounced per panel).
  - `ws.ts` forwards it as a `prepare_plan.draft` socket message.
  - `hub.go handleCommand` (`CmdPreparePlanDraft`) stamps `PlayerID` and
    relays it to every client past the outbox (`broadcastNowEvent`, ADR-010) —
    explicitly *"a UI hint, not a state change"*: no validation, no DB write.
  - `ws/plans.ts` (beside the table page) files it in `ctx.preparePlanDraft` under its turn, and the
    page draws it only while that is the turn on screen (`lib/plans/turnDraft.ts`: a
    phone that slept holds a draft no event will clear). Non-focus viewers render from
    `prepDraft` (guarded by `plan_type` so a stale card can't leak). Since PR #254
    (2026-12-02) the form is drawn through `copyContext` as the focus player's own
    screen (`currentPlayerID` = the preparer, `viewerID` = the real viewer,
    `copy: true`); `copyGuard` makes it inert, not native `disabled`. `readOnly`
    still decides from the real viewer who emits the draft and who may submit.
- **When to use:** showing selections *before* they're committed, where losing
  them on refresh is acceptable and they must never be mistaken for real state.

> **Amendment (2026-10-31).** Tier 2 for resolution was considered and dropped by
> the owner. The paragraph below is kept as the design, not a plan.
> Confirmed 2026-11-30: a resolution watcher's copy shows the actor's options and
> their committed picks (DECISIONS, Screen anatomy, "Several players acting").

Extending Tier 2 to plan **resolution** (so viewers see uncommitted in-progress
resolve selections, not just prep) is a clean, reusable addition: mirror the prep
plumbing with a `resolve_plan.draft` command/event, an
`emitResolveDraft`/`resolveDraft` pair on `PlanContext`, one ephemeral `case` in
the hub, and per-panel opt-in. It is **separate infra from Tier 1** and not
required by it.

## Consequences

- New read-only work names its tier explicitly. Default to **Tier 1** for
  anything that represents a committed choice; reach for **Tier 2** only for
  pre-commit hints where ephemerality is acceptable.
- Closing Tier-1 gaps means persisting specifics in `resolution_data` (no
  migration — it's JSON) rather than relying on the chat log alone, then
  rendering them read-only to all. The chat/action log remains the durable
  human-readable record; the two are complementary.
- Tier 2's ephemerality is a feature: never persist a draft, never trust it as
  state, always clear it on the committing transition.
- Seek Answers is the first buffet plan to close its Tier-1 gap (declared
  truths, asked questions + answers, revealed assets persisted and shown
  read-only to all; the missing `reveal_secret` log added). ~~Chronicle Histories
  and Spread Rumors remain Tier-1 gaps and are candidates for the same
  treatment.~~ **Closed 2026-07-26** — see
  [READONLY_TIERS_ROUND2_PLAN.md]. All three
  buffet plans now record per-step specifics and render a "Resolved so far"
  block plus a greyed picker mirror; the shared recipe
  (`.resolve-mirror-wrap` / `.resolved-so-far`) lives in `planPanel.css`.
- A Tier-2-for-resolution channel was documented here so it need not be
  re-investigated. It has since been dropped (see the amendment above).

## The dramatic-irony convention (2026-07-26)

Read-only display raises a companion question this ADR originally ducked: what to
do when the *fiction* conceals something the *players* already know. The ruling is
that suppressing the player-level fact is the wrong instinct — it protects an
anonymity the surrounding public record has usually already given away, and it
costs the table the pleasure of knowing more than their characters do.

Where the two levels diverge, emit **both**, framed differently:

| Frame | Example |
|---|---|
| What the **characters** know | `rumor.created` — "Rumor spread from unknown source: …" |
| What the **players** know | `plan.spread_rumors` — "Alice hid themselves as the source — no one at court knows the rumor came from them. The secret is discoverable from **Alice's Diary**." |

Naming the object that shelters a Secret is a deliberate breadcrumb, not a reveal:
at a physical table it is obvious which card carries a secret, and *reading* it
still costs a break or a steal. **The Secret's text remains confidential** — it
never enters `resolution_data` and never enters the action log. That rule is
untouched by this convention.

Precedent predating the ruling: Clandestinely Liaise's `PreparedDescriptor`
("more fun for the table to know a clandestine meeting is brewing"). Applied so
far to Spread Rumors' hide-source; the other plans have not been swept. Principle 5 now
carries the general rule.
