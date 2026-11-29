# Someone else's pick is grey (theirs state)

## What changed and why

Ruled by the owner on 2026-11-29: a pick the viewer didn't make wears the
selected frame in `--color-text-secondary`, never bright gold. Gold means
"you", so a watcher who sees the focus player's choice was being told the
choice was theirs-as-yours.

- **The shared state.** A `theirs` prop, beside `selected`, on `Chip`,
  `OptionCard`, `AssetCardSelectable` and `Checkbox`. It is passed with
  `selected` (or `checked`), and the element then carries a `theirs` class and
  never a `selected` one, so nothing that means "you picked this" can match it.
  The styles live in `chip.css`, `optionCard.css`, `checkbox.css`
  (`.check-box.theirs`, for the box and tick of a card or a checkbox) and
  `AssetCardSelectable.svelte` (`.card.theirs`). The recipe is in
  `docs/STYLE_GUIDE.md`, beside the chip's selected recipe.
- **Who it is for.** `theirs` means "the viewer didn't make this pick". It is
  NOT the same as "the viewer is not the focus player": a non-focus player can
  be the one picking (the Mar choice, a counter-demand, the addendum). Each
  call site gives its own condition, below.
- **The scene setup.** A watcher's copy passes `theirs` to every holding card,
  time chip, the always-present main character and every peer card. A typed
  place or typed time wears the 2px selected frame once it holds text (focused
  or not); a watcher's copy wears the grey frame. An empty field shows only its
  focus ring.
- **The plan grid.** `PlanPanel.svelte` passes `selected` to the focus player
  and `theirs` to a watcher. `planPanel.css`'s `.mirrored` rules are replaced by
  `.plan-card.theirs`.
- **The prep forms.** A prep form is the focus player's draft; a watcher's copy
  is read-only, so `readOnly` there means "not the focus player" and it is
  correct to grey it.

### Every `theirs` call site and its condition

| Where | Passes `theirs` when |
|---|---|
| `SceneSetupForm.svelte`: holding cards, time chips, always-present card, peer cards | `readOnly` (the viewer isn't the focus player) |
| `SceneSetupForm.svelte`: typed place, typed time (class) | the field holds text and `readOnly` |
| `PlanPanel.svelte`: plan grid card (class) | `picked && !isFocusPlayer` |
| `plans/CardPicker.svelte`: cards and marginalia cards | the caller's `readOnly` (see the callers below) |
| `plans/PlayerChips.svelte` | `theirs`, falling back to `readOnly` |
| `plans/seek/AskQuestion.svelte` (PlayerChips) | `!canSubflow`: the asker keeps gold after a veto locks the chips |
| `plans/MakeMarPicker.svelte`: option cards | the caller's `readOnly` (Exchange Courtiers passes `!choiceActor`) |
| `plans/ChronicleHistoriesPanel.svelte`: Make option chips | `!amChoiceActor` |
| `plans/ChronicleHistoriesPanel.svelte`: Mar option chips | none: each player's own choice |
| `plans/MakeDemandsPanel.svelte`: prep option cards | `readOnly` (the prep draft) |
| `plans/MakeDemandsPanel.svelte`: a committed take ("Taken by") | `holder !== currentPlayerID` |
| `plans/MakeDemandsPanel.svelte`: next-picker options, counter-target options | none: the viewer's own pick |
| `plans/ProposeDecreePanel.svelte`: addendum chips | none: the signatory's own pick |
| `plans/MakeIntroductionsPanel.svelte`: peer-count chips (prep) | `readOnly` (the prep draft) |
| `plans/duel/DuelTermsFields.svelte` (duel prep) | `readOnly` (the prep draft); festivity passes nothing |
| `plans/rumors/PrepForm.svelte`: Keep it secret (`Checkbox`) | `readOnly` (the prep draft) |
| `plans/liaise/PrepForm.svelte`: meeting-peer pickers | `readOnly` (the prep draft), and the pickers are inert too |

Every caller of `CardPicker` and `MakeMarPicker` that passes `readOnly` was
checked the same way: prep callers pass "not the focus player", and resolution
callers pass a flag that is true only for a viewer who is not the one choosing
(`!amChoiceActor`, `!isActor`, `!canSubflow`, `!choiceActor`).

## How it was verified

- `make check-fast` passed on the final branch state (EXIT=0): lint, Go unit
  tests, svelte-check and the full Vitest suite, hooks, the tracker check.
- New tests:
  - `shared/theirsPick.test.ts`: the theirs class on a chip, an option card and
    an asset card (and not `selected`); the grey frame resolved through the
    cascade, disabled or not; the grey box and tick; the option card's badge
    and tick come after the disabled rules that would take them faint.
  - `theirsPick.test.ts`: a watcher's scene picks carry no `selected` class; the
    typed place and time are `theirs` for a watcher, and empty fields are
    neither; the focus player's typed field draws the gold frame; the plan card's
    grey frame and tick; no `.mirrored` left.
  - `plans/seek/AskQuestion.test.ts`: after a veto, the asker's own forced target
    is `selected` and not `theirs`; everyone else sees it `theirs`.
  - `plans/liaise/PrepForm.test.ts`: a watcher's meeting-peer cards are
    `aria-disabled` with no tab stop; the preparer's own cards are live.
  - `shared/Checkbox.test.ts`: a ticked box the viewer didn't tick carries
    `theirs`; the grey box holds for a disabled, ticked watcher's box.
  - `plans/MakeDemandsPanel.test.ts`: the committed take is `selected` for the
    player who took it and `theirs` for a bystander.
- Prove-it checks: setting the chip's theirs colour to gold fails two tests
  (restored). The option card badge order and the checkbox selector are
  pinned by the tests above.
- Before/after at 375px, the same accounts (`rowan` focus, `wren` and `ash`
  watchers), each view in its own browser context. The "before" is
  `f0e9089f`, the commit before #155 merged, built in a temporary worktree.
  Gold counts from the DOM, watcher side:
  - scene setup: before, the holding, the peer and the always-present card are
    all `selected`; after, none are, and three `theirs` cards are drawn.
  - typed fields: before, no typed field carries any state; after, the typed
    place and time are `theirs` for the watcher and gold for the focus player.
  - plan prep (Spread Rumors): before, the card and the `wren` owner chip are
    gold for the watcher; after, the card is `theirs` and the chip `chip theirs`.
  - The non-focus actor's own pick (eli, a Chronicle Mar choice, after the
    pre-roll and a forced mar): `chip selected`, `aria-pressed="true"`, gold in
    the framed shot.
- e2e: 157 tests across 16 specs passed, 0 failed, against this worktree's own
  server on a private database: scenes, the three rumors specs, the two liaise
  specs, chronicle histories, make demands, propose decree, make introductions,
  exchange courtiers, seek answers, propose duel, host festivity, spread
  propaganda and make war. No spec was failing on `main`.

Not run: `make test-integration` (no Go code changed; CI runs it).

## Behaviour changes to look at before merging

- A watcher's scene picks, and the always-present card, are grey, not gold.
  The focus player's own view is unchanged except that a typed field now wears
  the gold frame while it holds text.
- A watcher's typed place and time keep normal text colour, not the faint
  disabled text. The words are the answer, so I kept them legible. (Open
  question: `docs/work/questions/theirs-pick-typed-text.md`.)
- A theirs chip's label is secondary text, so it differs from a locked chip's
  faint words. (Same question file.)
- Liaise's meeting-peer pickers sat in a disabled fieldset without a `readOnly`
  prop. By the markup, the cards are `span` checkboxes, which a fieldset does
  not disable, so a watcher's copy looked tappable. I did not tap it in a
  browser. They now take `readOnly`, so the copy is inert by construction.
  This is a behaviour change beyond the colour.
- Make Demands' "Taken by" cards: the taker sees gold, everyone else sees grey.
  Before, every watcher saw the take in gold.
- `DuelTermsFields` takes a new `theirs` prop, passed by the duel prep form.

## Open questions for the owner

- `docs/work/questions/theirs-pick-typed-text.md`: should a watcher's copy of a
  typed scene answer stay in full colour (as built), and is the theirs chip's
  secondary label the right difference from a locked chip's faint words?

## Noticed, not fixed

- `plans/ExchangeCourtiersPanel.svelte`, the trade peer picker (around line
  421), has no `readOnly` prop. I read it as the target's own branch, so the
  viewer's own pick, but did not verify it at 375px.
- `plans/ChronicleHistoriesPanel.svelte`, the Mar peer picker (around line 605),
  has no `readOnly` prop. It sits in an `amChoiceActor` branch, which I read as
  the actor's own view, but did not verify it at 375px.
- `plans/liaise/ThingsWeShare.svelte` and `plans/liaise/SecretsWeKeep.svelte`
  draw their picks without a mirror flag. I read them as the viewer's own
  picks, but did not check a watcher's view of them.
- No tracker item in `docs/work/next/` matched this brief, so none was deleted.
