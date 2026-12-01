# Inline text: the rest of the names in strings

## What changed and why

The first pass (`inline-names-in-strings-06372c.md`) built the tools; this one converts the places it left,
so a player's name is drawn in their colour and an asset's italic wherever it sits in a sentence.

- **A new slot kind, `{a7}`** (`lib/slotText.ts`, `<SlotText assets>`): an asset, drawn by `<AssetName>`.
  `plainSlots()` turns slot text back into plain words for an `aria-label`. Needed because Spread Rumors'
  option lines name an asset (the main character) as well as players.
- **War's join choices** (`warText.ts` `joinChoices`, `WarStatus.svelte`): the chips, the main button, the
  cost sentence and the side headings are slot text (`Join {p1}`, `{p1}’s side`). `joinChoices` no longer
  takes `players`. A chip's label is wrapped in one `<span>` (a chip lays children out with a gap, which
  opened a hole after "Join").
- **Difficulty reasons** (`lib/plans/difficulty.ts`): the reason is slot text; `DifficultyMeter` takes
  `players` and draws it. `DifficultyEnv` lost `players`, since nothing reads it there now.
- **`DiceRollPanel`, `MainCharacterChoicePanel`, `MainEventView`**: the `playerNameMap` prop is gone from all
  three (and from `ShakeUpView`'s call). The roll's headline ("wren rolls two dice…") is slot text; the
  roster and the commit feed draw `<PlayerName label>`, and the commit feed's asset is now `<AssetName>`
  (italic); the "waiting on" names are `<PlayerNames>`; `heldDecisions` is slot text. A die tile's
  tooltip / accessible name stays a plain string.
- **Spread Rumors**: `rumorOptions` builds slot text (`{p2}`, `{a7}`), drawn in the picker (`Stepper` children;
  its `aria-label` uses `plainSlots`), "Choices applied" (`ChoicesApplied` takes optional `players` / `assets`)
  and the "What can happen?" tab (`Buffet` now slots its option labels too, and takes `assets`).
  `scene.actorName` / `shelterName` are gone (the one comparison uses ids). `TakeConsent`: the `EndsNote`
  names the asker through children, "Asking <name> to give up <asset>" draws the asset italic. Also
  "Break <main character>" and the hide-source picker's label.
- **The "will be leveraged" notice** in `DiceRollPanel` draws each drafted asset with `<AssetName>` (asset slots).
- **Fallbacks when a name can't be found** changed with the move to slots: a difficulty reason with no player
  reads "a player" (was "?"), a rumor option with no target owner reads "the asset’s owner" (was "?"), and the
  main-character screen's unknown waiter reads "?" in the unknown-player grey (was "Player N").
- **The duel**: looked again after the take redesign (#171). Everything left that builds a name into a string
  is an `aria-label` (`playedLabel`, `remainingLabel`) or a stake name, which is an asset's own card text, so
  nothing changed. `AssetCreationForm` has none either.

Both tracker items are deleted. The style guide's "A name inside a string" paragraph now names the asset slot
and no longer points at the tracker.

## How it was verified

- `make check-fast`: passes.
- Unit tests: `warText`, `difficulty`, `WarStatus`, `PlanDifficulty`, `DiceRollPanel`, `EndsNote` (the
  main-character screen), `SpreadRumorsPanel` (picker, waiting line, consent line), `namesInStrings` (asset
  slot, `plainSlots`). Several panel tests that stripped tags with a space now unwrap a name's span first.
- Eight mutations each turned a test red: the war chip, the difficulty reason, the roll headline, the
  held-decision line, the waiting names, the rumor picker's text, the take's asset, the asset slot.
- Playwright e2e on my own server (`:8197`, private database): `make_war`, `spread_rumors*`, `main_event_seed`,
  `make_demands`, `seek_answers`, `play_steps`, `propose_duel`, `spread_propaganda`, `propose_decree`:
  98 passed. After review, with the final build: `chronicle_histories`, `exchange_courtiers`, `shake_up`,
  `host_festivity`, `make_introductions`, `clandestinely_liaise`, with `make_war`, `spread_rumors*`,
  `make_demands`, `seek_answers`, `spread_propaganda` again: 142 passed.
- 375px, main (`:8080`) against my branch: War's join chips and button for a bystander, the roll step
  (headline and difficulty reason) as Make Demands' actor, and Spread Rumors' mar option picker as the
  counter-rumor's author. Also looked at the roster text.
- **Not looked at in a browser:** Spread Rumors' consent screen and "What can happen?" tab, the held-decision
  notice, the waiting-on-main-character screen, the commit feed and the leveraged notice (unit tests render them).
- No Go changed, so `make test-integration` was not run.

## Behaviour changes to look at before merging

- A name in a Spread Rumors option, the roll headline and a difficulty reason now takes its player's colour;
  inside the war join chips and the main button it takes the control's colour, as the style guide says.
- The roll's commit feed shows an asset italic, and the roster and feed draw each player's shape before the
  name (the shape was already there, now through `<PlayerName label>`).
- "Break <main character>" in Spread Rumors is italic where it names the asset.

## Open questions for the owner

None.

## Noticed, not fixed

- Seek Answers' and Spread Propaganda's `Stepper` labels pass `opt.label` as aria text and children as a plain
  string; neither names a player today.
