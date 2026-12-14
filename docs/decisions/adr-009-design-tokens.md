# ADR-009: Two-tier colour tokens (primitive ramps + semantic aliases)

**Status:** Accepted — implemented; palette replaced 2026-11-11 (see Rev 3)
**Date:** 2026-07-14

> **Rev 3 (2026-11-11): the palette and the role map are replaced.** The
> two-tier architecture stands: hex values only in `app.css`'s primitive
> block, components on semantic aliases, and the guard test. What each
> colour means, and its values, now come from Screen anatomy
> ([screen-anatomy/](screen-anatomy/README.md)), in the
> [Foundations](screen-anatomy/foundations.md) and
> [Colour](screen-anatomy/colour.md) blocks (ruled 2026-11-09 to
> 2026-11-10). Those rulings bring new player colours, a deep gold and a
> bright gold, violet retired, three surfaces, three text shades and
> borders at about 3:1. Adding the primitives they name needs no further
> change here. Any other new step still has to clear the ΔE 6
> near-duplicate bar below. The role map below, and Rev 2's, are history.

> **Implementation status (2026-07-14): all three migration PRs DONE.**
> PR 1 `9d90b9f` (61-step primitive block, semantic aliases, the new
> `--color-warning{,-bg,-border}` family, ~30 identity/FREE/SAFE raw-hex
> replacements). PR 2 `43c52a8` (all VISIBLE merges; hover/at-risk-hover
> become `color-mix()` recipes — fixing the darker-than-base invisible
> warm hover; war-button per-hue focus rings deleted in favour of the
> app-wide accent outline; LawsRumors/demand-overlay live fallbacks
> tokenised). PR 3 `dedb4f7` (`designTokens.test.ts` guard — colour
> literals outside `app.css` fail `make check-fast`; dead fallbacks
> deleted; `docs/STYLE_GUIDE.md` written). Zero colour literals remain
> outside `app.css`. Open questions Q1–Q2 (warm-tint amplification,
> bg-vs-sunken step) remain open by choice; each is a one-line alias or
> primitive change. Q3–Q5 were resolved in PR 2 as proposed (gold focus
> ring; war chips mapped onto ramps; violet sanctioned). Optional
> `/dev/styleguide` route not built (it was later, in #78).
>
> **Rev 2 (2026-07-15):** a post-migration audit plus design rulings
> resolved Q1 (warm *borders* only, via gold-850) and Q2 (keep), and
> reassigned roles: orange = the one warning family (amber retires),
> danger ≡ at-risk (red-600 becomes suit-only bespoke), blue = attention,
> violet = procedural. Follow-up work is tracked in
> `adr/archive/COLOR_ROLES_PLAN.md`, which supersedes this ADR's role map.
>
> **Rev 2 complete (2026-07-15):** all three `archive/COLOR_ROLES_PLAN.md` sessions
> landed same-day. Session 1 (vocabulary/alias merges), Session 2 (the five
> chip trios + the resolving-badge/war-button experiments, user-confirmed
> violet and two-state red/warning), Session 3 (pruned the 14 primitives
> the merges freed — the full amber block, `red-100/400/800/900`,
> `violet-300/900`, `blue-950`, `neutral-200`, `orange-800`, plus
> `green-900`, an orphan found during the audit: its only consumer,
> "resolved-chip bg", was replaced by the green chip trio's `green-950` in
> Session 2 without pruning the old step). 61 primitives → 46. Re-run
> ΔE76 sweep found no unintended cross-family near-duplicates among the
> survivors (closest pairs are unrelated very-dark steps, e.g.
> neutral-950 vs gold-950 at ΔE 7.1). `docs/style/colour.md` carries the
> final family map and the chip-trio recipe table.

## Context

A July 2026 audit (after commit `770bccd` "Centralize more colour hexes")
counted every colour literal in `frontend/src`: **116 distinct colours** —
51 defined as `--color-*` tokens in `app.css`, ~65 raw hexes across 18
files. Clustering all 116 by perceptual distance (CIE Lab ΔE):

- At ΔE < 2.5 (imperceptible even side by side), 15 colours collapse into 3
  groups — e.g. `--color-surface-chip #1d1d1d` vs `--color-surface-sunken
  #1e1e1e` (ΔE 0.5), and `--color-surface-warm #242420` vs its *hover*
  `#232320` (ΔE 0.8, and the hover is darker — an invisible hover state).
- At ΔE < 5 (distinguishable only as adjacent large fills), 44 colours sit
  in 9 clusters. For non-adjacent UI these are accidental near-duplicates:
  hexes retyped from memory (`#34332f` vs `--color-border-warm-faint
  #383530`, `#3e3e3e` vs `#444`, `#4a3f24` vs `#4a3a20`), parallel
  warm/cool twins, and three different parchment card-face whites.

The existing single-tier token layer can't prevent this: nothing stops a
new component from minting `#3a322b` when `#3a3020` exists. Token names
also drift toward usage sites ("MC-toggle idle state, successor crown")
rather than roles, and five hand-picked "warm border" tokens form an
unacknowledged ramp.

## Decision

Adopt a **two-tier token architecture** in `app.css`:

1. **Tier 1 — primitives**: fixed colour ramps named `--<family>-<step>`
   (Tailwind-style steps, 50 = lightest → 950 = darkest). Primitives are
   the *only* place a hex literal may appear. **61 primitives** replace the
   116 ad-hoc colours.
2. **Tier 2 — semantics**: the existing `--color-*` names survive as
   aliases of primitives (`--color-accent: var(--gold-400)`). Components
   keep referencing semantics; new semantic names must describe a **role**,
   never a usage site. Multiple semantics may alias one primitive (e.g.
   `--color-suit-red` and `--color-at-risk-border` both → `--red-600`);
   the distinct names preserve meaning while the paint consolidates.

Rule for adding a colour: **pick an existing primitive step.** A genuinely
new primitive requires updating this ADR (the bar is "no step within
ΔE ≈ 6 fits the role").

Rule for choosing a merge target: **an incumbent value, token first —
never an average.** Averaging creates a 117th colour (every member
shifts, nothing stays verified); picking the incumbent means the
dominant member changes zero pixels and only stragglers move. Tokens
win because they are the member most likely to be deliberately tuned
(`--color-text-muted #999999` is the AA-contrast floor on `--color-bg`).
Tie-breakers: most usages, then evenness of the ramp's lightness
progression, then contrast against real pairings. "Maximally distant
from other colours" is explicitly rejected — ramps want orderly adjacent
steps, not mutual distance.

Deferral property: because components reference **semantic** names and
PR 1 merges paint, not names, every open question below stays reversible
after PR 1. During migration, a raw hex is replaced by the semantic
token matching its role where one exists (`#242420` →
`var(--color-surface-warm)`, not `var(--neutral-850)`); only true
one-offs with no role go straight to a primitive. Re-amplifying a merged
distinction later is a one-line alias repoint.

### The ramps and the full merge map

Every one of the 116 colours maps below. "←" lists absorbed values with
verified ΔE and a class: **FREE** (< 2.5, imperceptible anywhere),
**SAFE** (2.5–5, visible only as adjacent large fills), **VISIBLE** (≥ 5,
hand-review during migration). Caveat: Lab exaggerates deltas between
very dark saturated colours (L < 15); the starred VISIBLE merges among
near-black washes are much closer on-screen than their ΔE suggests.

**neutral** (cool greys — chrome, elevation ladder, plain text)

| step | hex | today / absorbs |
|---|---|---|
| neutral-950 | `#1a1a1a` | `--color-bg` |
| neutral-900 | `#1e1e1e` | `--color-surface-sunken` ← `#1d1d1d` chip fill (0.5 FREE), `#1d1d1a` warm-sunken (2.3 FREE) |
| neutral-850 | `#252525` | `--color-surface` ← `#222` TrackBoard stripes (1.5 FREE), `#232320` warm-hover (2.4 FREE), `#242420` warm tile (2.9 SAFE), `#2a2620` ChatPanel composer (4.7 SAFE) |
| neutral-800 | `#2a2a2a` | `--color-surface-2` ← `#2a2a26` warm-active (2.8 SAFE) |
| neutral-700 | `#333333` | `--color-border` ← `#2e2e2e` border-subtle (2.3 FREE), `#34332f` SuggestionPicker hover (2.7 SAFE), `#383530` border-warm-faint (3.8 SAFE) |
| neutral-600 | `#444444` | `--color-border-strong` ← `#3e3e3e` secondary-btn hover (2.6 SAFE) |
| neutral-500 | `#555555` | `--color-neutral` ← `#5a5a52` border-warm-hover (5.2 VISIBLE) |
| neutral-400 | `#8a8a8a` | `--color-text-faint` |
| neutral-300 | `#999999` | `--color-text-muted` |
| neutral-200 | `#cccccc` | `--color-text-plain` ← `#d9d9d9` overlay dashed border (4.6 SAFE) |
| white | `#ffffff` | selected-tile / kick-button text |

**parchment** (warm paper & body text)

| step | hex | today / absorbs |
|---|---|---|
| parchment-50 | `#fdf6e3` | card face ← `#fff4e5` warning-bg fallback (2.5 FREE), `#f4ecd8` cardGlyph face (3.5 SAFE) — one white for all playing-card faces |
| parchment-100 | `#e8e4d9` | `--color-text` |
| parchment-200 | `#cfcabd` | `--color-text-secondary` ← `#d8d2c2` card-spent (3.3 SAFE), `#c8c0a8` planPanel text (7.1 VISIBLE), `#d4c5a8` LawsRumors live fallback border (9.5 VISIBLE) |
| parchment-300 | `#b0a890` | `--color-text-tertiary-warm` ← `#b8b0a0` plan-card selected desc (5.4 VISIBLE) |
| parchment-500 | `#6a6a64` | `--color-text-faint-warm` |

**gold** (the brand gilt; fills, borders, active states)

| step | hex | today / absorbs |
|---|---|---|
| gold-100 | `#ffe8b8` | `--color-accent-bright` |
| gold-200 | `#e8d8a0` | persona-selected text ← `#f0e0a8` war-pending text (2.8 SAFE), `#e0d4b0` duel-tray text (10.5 VISIBLE) |
| gold-300 | `#d9bb80` | `--color-accent-hover` ← `#d0b060` war-pending focus ring (11.8 VISIBLE → focus-ring recipe, §Recipes) |
| gold-400 | `#c8a96e` | `--color-accent` — the brand |
| gold-450 | `#b89446` | `--color-tone-avoid` (domain swatch, kept) |
| gold-500 | `#a89464` | `--color-accent-muted` |
| gold-600 | `#8a7a52` | `--color-accent-dim` ← `#8a7d61` LawsRumors `NEUTRAL` const (7.2 VISIBLE) |
| gold-700 | `#6a5a3a` | ChatPanel divider ← `#5a4a2a` border-warm-antique (6.7 VISIBLE), `#6a5824` war-pending border (11.4 VISIBLE) |
| gold-800 | `#4a3a20` | `--color-border-warm-strong` ← `#4a3f24` SuggestionPicker selected (3.2 SAFE), `#4a3e1a` war-pending hover (6.0 VISIBLE → hover recipe), `#4a4030` border-warm-muted (7.9 VISIBLE) |
| gold-850 | `#3a3020` | `--color-border-warm` ← `#3a3326` accent-muted-bg (3.0 SAFE), `#3a2f18` chip-active-bg (4.7 SAFE), `#3a322b` WarStatus border (6.2 VISIBLE), `#3a3014` war-pending chip bg (7.6 VISIBLE) |
| gold-900 | `#2a2010` | `--color-surface-gold-dim` ← `#2a2418` BoutsPhase tray bg (3.9 SAFE) |
| gold-950 | `#1e1a10` | `--color-surface-warm-panel` ← `#221d10` surface-active (2.7 SAFE) |

**amber** (warnings / "resolving" — new semantic family, currently ad-hoc)

| step | hex | today |
|---|---|---|
| amber-300 | `#e0a040` | resolving-badge text |
| amber-600 | `#b8860b` | demand-overlay accent fallback |
| amber-700 | `#8a6030` | resolving-badge border ← `#8a6a3a` planPanel border (6.2 VISIBLE) |
| amber-800 | `#8a5300` | warning-fg fallback (dark text on parchment) |
| amber-950 | `#3a2800` | resolving-badge bg |

**orange** (leveraged / war-mixed)

| step | hex | today |
|---|---|---|
| orange-200 | `#f0c898` | war-mixed text |
| orange-400 | `#d98b3f` | `--color-leveraged` ← `#d08850` war-mixed focus ring (10.7 VISIBLE → focus-ring recipe) |
| orange-700 | `#6a4024` | war-mixed border |
| orange-800 | `#4a2a1a` | war-mixed hover bg |
| orange-900 | `#3a2214` | war-mixed bg |

**red** (danger / at-risk / war / suits)

| step | hex | today / absorbs |
|---|---|---|
| red-100 | `#ffd9d4` | kick-banner text ← `#f0c8c0` war-active text (6.2 VISIBLE) |
| red-200 | `#f0b0b0` | interfere-die text ← `#c89088` war count text (13.6 VISIBLE — hand-review, genuinely its own colour today) |
| red-300 | `#e07070` | `--color-danger` ← `#c96a6a` at-risk-text (8.2 VISIBLE), `#d07060` war focus ring (9.5 VISIBLE → focus-ring recipe) |
| red-400 | `#d65a5a` | `--color-at-risk` ← `#c44545` at-risk-border-hover (7.7 VISIBLE → hover recipe) |
| red-500 | `#b35454` | `--color-danger-muted` ← `#a05050` torn-mark (7.4 VISIBLE) |
| red-600 | `#b03030` | `--color-suit-red` ← `#b03a3a` at-risk-border (5.6 VISIBLE) |
| red-700 | `#6a2424` | war-button border ← `#6a3030` planPanel danger border (7.4 VISIBLE), `#7a1f1f` kick-banner bg (10.5 VISIBLE) |
| red-800 | `#5a2020` | war count divider ← `#4a1a1a` war hover bg (6.2 VISIBLE → hover recipe) |
| red-900 | `#3a1414` | war-active bg |
| red-950 | `#2a0a0a` | vote-harder / interfere bg ← `#2a1010` interfere-die bg (3.2 SAFE), `#1f0a0a` mar-banner bg (7.9 VISIBLE\*), `#1e1010` planPanel danger bg (10.3 VISIBLE\*) |

**green** (success / tones)

| step | hex | today |
|---|---|---|
| green-300 | `#6dbf7a` | `--color-success` |
| green-500 | `#4f8a5c` | `--color-tone-include` (domain swatch, kept) |
| green-700 | `#3d4d3d` | prologue done-item border |
| green-900 | `#1a3a1a` | resolved-chip bg |
| green-950 | `#0a2a0a` | vote-easier bg ← `#0a2a1a` aid-selected bg (9.6 VISIBLE\*), `#0a1f0a` make-banner bg (9.8 VISIBLE\*) |

**blue** (info / activity highlight)

| step | hex | today |
|---|---|---|
| blue-300 | `#6dbfe0` | `--color-highlight` ← `#7fb5d6` HelpContent example dot (7.5 VISIBLE — it illustrates the highlight cue and should literally be `var(--color-highlight)`) |
| blue-500 | `#6090c8` | `--color-info` |
| blue-950 | `#14222a` | record-row highlighted bg |

> **Superseded — see "Blue ramp, rev 2" below.**

**violet** (prologue track + roll-voting accent)

| step | hex | today |
|---|---|---|
| violet-200 | `#c890e0` | voting-chip text |
| violet-300 | `#a895c0` | track-marker text |
| violet-600 | `#5b4c6a` | track-marker border |
| violet-900 | `#2c2638` | track-marker chip ← `#3a2a3a` voting-chip bg (5.6 VISIBLE) |
| violet-950 | `#1f1d23` | track-marker bg |

**Tally:** 61 primitives; 53 colours absorbed (6 FREE, 16 SAFE, 31
VISIBLE); 2 become recipes (below). 116 accounted for.

### Orphan prune + the missing warning ink (2026-08-16)

Three primitives were referenced by nothing and are gone: **50 → 47**.

| pruned | why it was stranded |
|---|---|
| `orange-200` | the war-button chip's hand-tuned text step |
| `orange-700` | the war-button chip's hand-tuned border step |
| `red-600` | the bespoke suit-red, reserved "never merge" for playing-card familiarity; the last card face went with the suits on 2026-08-04 |

The two orange steps are open question **4** answered by events: the war
chips were regenerated onto the `--color-warning-*` trio, which is
900/**600**/**400**, and nobody pruned the steps that left behind. They
survived for months inside `docs/STYLE_GUIDE.md`, whose chip-trio table went
on publishing `orange-900 / orange-700 / orange-200` as *the warning trio* —
a recipe that had never been true of warnings and by then resolved to
nothing at all. Both have been corrected. **A doc that names a token should
be treated as a claim to verify, not a fact**: this one sent a colour audit
looking for a trio the app had never worn.

One semantic added: **`--color-warning-ink`** (= `orange-600`), the warning
mark on a *parchment* ground, as ink or hairline. This ADR already named the
role — "the 'dark ink on a parchment ground' job that `orange-600` does for
warnings" — when justifying `blue-600`, and gave blue
`--color-highlight-ink` for it, but orange never got the mirror. Two
plan-panel rules (`planPanel.css` `.res-warning`, `TargetPlanDemandOverlay`
`.demand-banner`) had been reaching past the semantic layer to raw
`var(--orange-600)` for want of the name; both now go through it. No paint
changed.

Also recorded in `docs/style/components/player-row.md`, not here: the **player-row state
channels** (waiting-on is a gold border in two tiers, never a fill; presence
is no longer drawn), which retired the app's largest gold fill after it
measured ΔE 4.8 from the closing stage's orange deadline row — under this
ADR's own ΔE 6 bar, between two *semantic roles* rather than two primitives.
The bar is worth applying to roles that share a screen, not just to steps
that share a ramp.

### Blue ramp, rev 2 (2026-08-01)

Blue was a two-step stub — `blue-300` and `blue-500` — sized for a family
that barely shipped anywhere. Two problems surfaced when the prologue
steal marking moved into it (orange → blue: a take is an *opportunity*
for the viewer, so the warning family was telling the wrong story).

1. **The two steps weren't the same hue.** `blue-300` sits at Lab hue
   236°, `blue-500` at 269° — a 33° swing. It was two unrelated blues, not
   a ramp.
2. **`blue-500` had drifted onto `--player-2` "Sapphire Blue"** (`#5e8cff`)
   at **ΔE 5.8** — under this ADR's own ΔE 6 near-duplicate bar, against a
   player colour that appears in *every* game (seat 2 exists at every table
   size).

Fix: regenerate the whole family on `blue-300`'s established hue (Lab
235°) at even lightness steps. `blue-300` is unchanged — the incumbent
already sat on the ramp, so per "keep the incumbent" there was nothing to
correct, and its existing sites (PublicRecord highlighted rows,
HelpContent's example dot) are untouched.

| step | hex | role | nearest existing primitive | ΔE vs `--player-2` |
|---|---|---|---|---|
| blue-200 | `#abdff5` | chip text | parchment-100, ΔE 19.7 | 24.1 |
| blue-300 | `#6dbfe0` | attention cue on dark (**unchanged**) | player-2, ΔE 19.3 | 19.3 |
| blue-500 | `#329cbe` | calm informational fill (was `#6090c8`) | player-2, ΔE 17.8 | **17.8** (was 5.8) |
| blue-600 | `#076780` | dark attention ink on parchment | neutral-500, ΔE 18.4 | 25.8 |
| blue-700 | `#215162` | chip/panel border | neutral-600, ΔE 14.6 | 30.6 |
| blue-950 | `#0c2933` | chip/panel fill | neutral-850, ΔE 10.8 | 41.2 |

Every new step clears the ΔE 6 duplicate bar against all 46 primitives
and all six player colours by a wide margin (worst case 10.8). `blue-950`
reads as a *tint* rather than another neutral: ΔE 11.0 from `neutral-900`,
matching the bar `violet-950` was retuned to in rev 1 (ΔE 11.3).

**`blue-600` is a genuinely new role**, not just a new step: the "dark ink
on a parchment ground" job that `orange-600` does for warnings. Nothing in
blue could do it before, which is why the steal ring's inner edge was the
one thing that got *worse* when it left orange. Both halves of the ring now
beat the orange original:

| | on the card face | on the tile behind |
|---|---|---|
| orange-600 / orange-400 (original) | 5.87 | 5.27 |
| blue-500 / blue-300 (interim) | 3.08 | 6.96 |
| **blue-600 / blue-300 (now)** | **5.97** | **6.96** |

New semantics: `--color-highlight-ink` (blue-600) and the
`--color-chip-blue-*` trio, which follows the standard formula (bg =
darkest step, border = hue-700, text = hue-200) and gives 10.6:1 text on
fill — comparable to the orange chip's 9.5:1.

**Tally:** 46 → 50 primitives.

### Recipes: derived states instead of hand-picked hexes

State variants stop being bespoke primitives. Standard formulas (modern
CSS `color-mix()`, already used in LawsRumors):

- **hover on a fill:** `color-mix(in srgb, <fill> 92%, white)`
- **hover/focus on a border:** `color-mix(in srgb, <border> 75%, white)`
- **tinted wash bg:** `color-mix(in srgb, <hue-300> 12%, var(--color-bg))`
- **focus ring:** one app-wide colour — proposal: `var(--color-accent)` —
  replacing the three per-chip rings (`#d07060`, `#d0b060`, `#d08850`)

This gives every hover the *same* perceptual delta app-wide and fixes the
invisible (darker-than-base) `--color-surface-warm-hover`. Two colours
that fit no ramp become recipes outright: MC-picker border `#5a3d3d` →
`color-mix(in srgb, var(--color-danger-muted) 40%, var(--color-surface))`,
its hover bg `#261b1b` → the 12% wash.

### Semantic-layer changes

- All 51 existing `--color-*` names are kept as aliases (zero component
  churn), except `--color-surface-warm-hover` (broken; replaced by the
  hover recipe). Values change only where the merge map says so.
- New semantics: `--color-warning` (amber-300), `--color-warning-border`
  (amber-700), `--color-warning-bg` (amber-950) — formalising the
  resolving-badge/warning ad-hoc palette.
- Dead `var(--x, #hex)` fallbacks (LawsRumors, SpreadRumorsPanel,
  RetinueView…) are deleted; `app.css` is global, so fallbacks only add
  drift risk. Exception: `TargetPlanDemandOverlay`/`planPanel` fallbacks
  that are *live* (the custom property is never set) get replaced by real
  tokens.
- Naming rule going forward: semantic = role, not site. Site-named tokens
  (`--color-chip-active-bg`, `--color-card-spent`) are grandfathered but
  renamed opportunistically when touched.

### Enforcement

A Vitest unit test (runs in `make check-fast` via `test-frontend-unit`,
no new tooling): glob `src/**/*.{svelte,css}` minus `app.css`, fail on
`#[0-9a-fA-F]{3,8}` or `rgb(a)(` literals, printing file:line. Grandfather
nothing — it lands in the final migration PR when the count is zero.

### Migration plan (three PRs)

1. **Plumbing + free/safe** — add the primitive block; repoint semantics;
   replace every raw hex whose mapping is identity/FREE/SAFE (~85 of 116
   colours). Imperceptible by construction; verify with before/after
   screenshots of the main table view.
2. **Visible merges** — the 31 VISIBLE mappings + recipe conversions,
   grouped by component (war-button chips, DiceRollPanel, TrackBoard,
   LawsRumors, planPanel, RetinueView), each with before/after
   screenshots. Includes the focus-ring unification.
3. **Guard + docs** — the Vitest guard, delete dead fallbacks,
   `docs/STYLE_GUIDE.md` (palette, typography rulings — italic
   asset names, bold only for numeric counters — spacing, states),
   optional `/dev/styleguide` route rendering the ramps and shared
   components live from `app.css`.

## Open questions (all deferred — 2026-07-14 ruling)

None of these block PR 1; per the deferral property above, each is a
later alias-repoint or primitive-value change. Q3–Q5 land with PR 2;
Q1–Q2 can wait past it — after PR 1 the palette is 61 real values, the
swatch board regenerates from the actual `app.css`, and "would an
amplified warm tile collide with anything?" becomes a one-command ΔE
check instead of guesswork. VISIBLE-classed *tokens* keep their literal
values in PR 1 (marked `PR2 (ADR-009)` in `app.css`) so PR 1 stays
sub-JND by construction.

1. **Warm micro-tints on tiles/sunken surfaces** (`#242420`, `#232320`,
   `#1d1d1a`, `#383530`): the warmth is imperceptible (ΔE ≤ 3.8 from the
   cool twins). Merge into neutrals (this ADR's mapping), or instead
   *amplify* the saturation so the warm-ledger effect is actually visible?
   The genuinely-warm panel family (gold-950/900/850) is kept either way.
2. **bg vs sunken** (`#1a1a1a` vs `#1e1e1e`, ΔE 2.0): the elevation ladder's
   bottom step is sub-JND. Keep as-is (cumulative ladder still reads),
   widen it, or merge?
3. **Focus rings**: unify on gold (`--color-accent`) as proposed, or keep
   per-family hues (then they become `color-mix` recipes off each chip's
   border)?
4. **War-button chips**: keep the three hand-tuned palettes mapped onto
   red/gold/orange ramps (proposed), or regenerate all three from the
   wash/border/text recipes — fewer primitives (orange-700/800/900 would
   go), slight visual change?
5. **Violet**: sanction it as the prologue/voting accent family (5
   primitives) as proposed, or fold the roll-voting chip into another
   family and keep violet track-only?

## Consequences

- Adding a colour becomes "pick a step" — near-duplicates become
  structurally impossible, and the guard makes the rule self-enforcing.
- 116 colours → 61 primitives now; the recipe pattern can take the
  dark-wash and state-variant steps down to ~45 later if desired.
- The 31 VISIBLE merges change real pixels; PR 2 is deliberately slow and
  screenshot-reviewed. Most touch single-use hexes in one component; the
  three riskiest (`#c89088`, `#e0d4b0`, `#d0b060`) are called out inline.
- Two domain swatches (`tone-avoid`, `tone-include`) and the suit colour
  stay pixel-identical — game-meaningful colours are never silently moved.
