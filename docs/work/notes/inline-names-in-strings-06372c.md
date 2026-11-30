# Inline text: the names that sat inside strings

## What changed and why

A component can't go inside a string, so every name built into one rendered plain. Each place now takes
one of three shapes (the new paragraph in "Inline text", `docs/STYLE_GUIDE.md`):

- **A snippet where a string prop was.** `OptionCard` (`title`, `description`, `reason`), `FormField` and
  `CardPicker` (`label`), `CardPicker` (`emptyMessage`) and `EndsNote` (children) take `string | Snippet`;
  every existing string caller is unchanged.
- **The ids passed down.** `CardPicker`'s `showOwner` / `ownerVerb` draws "Owned by <name>" (replaces ten
  `ownerLabel` strings; the card's own words, "Your own" or "New to court", still win);
  `AssetCardSelectable`'s `ownerNote` snippet ("Played by <name>" in Scene Details, the Shake-Up spend card);
  `DelayThresholdNote` takes `players` + `preparerID` instead of a name; `SimultaneousRevealInput` takes
  `players` and its participants carry `name_id` (the preparer's seat names its stand-in), with the list
  extracted to `RevealedFaces`; the Prologue's "took X from <owner>" carries `ownerID`, and a take step's
  title in the claim modal draws its holder; `war/WarNameText` draws the war's name (`warName` stays for plain text).
- **A slot** where the wording is built in a `.ts` file: `lib/slotText.ts` + `shared/SlotText.svelte`
  (`{target}`, `{host}`, `{p12}`). Used by Make Demands' option lines and "What can happen" (`Buffet` takes
  `slots`), the Host Festivity stand-in's Mar cards and lock reason, and Spread Propaganda's interferer tally
  (`nameOf: playerSlot`).

Also reshaped, in the same spirit: Exchange Courtiers' accept clause and Propose Decree's addendum `EndsNote`,
Make Demands' plan and defer cards, Re-Aim's plan card, Seek's and Liaise's empty messages and labels, the
demand overlay's re-aim reasons, Spread Propaganda's `whoHas`, Make Introductions' hint, Retinue's at-risk
notice and the Endgame vote's tie-break line. An option card is now a control for names: its names take the
card's colour (`.option-card .player-name`, as in a chip; the style guide's table row is untouched until the owner
rules, see `docs/work/questions/pickable-cards-name-colour.md`). A card that can't be picked fades the name in its
owner line.

Left out (the item file now lists it, and a second item covers the duel / Spread Rumors / asset form files this
brief fenced off): war join chips, difficulty reasons, `DiceRollPanel`'s `playerNameMap`.

## How it was verified

- `make check-fast`: passes (Vitest, svelte-check, Go vet, guards).
- New Vitest render tests (`plans/namesInStrings.test.ts`, plus cases in `MakeDemandsPanel`, `planPanelsC`,
  `standInLines`, `prologueScreens`): one representative per group, through `svelte/server` `render()`.
  Seven mutations (SlotText, CardPicker's owner line, the delay note, the war name's spaces, the prologue take,
  the festivity slot, the reveal's seat→name map) each turned a test red.
- Playwright e2e on my own server (`:8187`, private database): `chronicle_histories`, `exchange_courtiers`,
  `make_demands`, `make_war`, `scenes`, `table_shell`: 89 passed.
- 375px before/after (main on `:8080`, my branch on `:8187`), actor and watcher: Make Demands before the dice
  (the "What can happen" tab), Make Demands' counter-demand card, the Make War delay reveal, and Chronicle
  Histories' pickers. **Not looked at in a browser:** the Exchange Courtiers accept clause, the Host Festivity
  stand-in cards, the Prologue take confirmation, Scene Details, the Shake-Up spend card, the war band, the
  Endgame vote line (all rendered in unit tests, several driven by the stand-in fixture from every seat).
- No Go changed, so `make test-integration` was not run.

## Behaviour changes to look at before merging

- **The war's name is no longer all red** (`WarName`, the war sheet's title): the names are their players'
  colours and the rest ("’s war on", "and others") stays the war's red. In the war band, a button, the whole
  name stays red (the control's colour wins). Say if the war's name should be one colour everywhere.
- **Inside an option card a name takes the card's colour**, not the player's (the Make Demands counter-demand
  "Defer — … wren prepares" card looks the same as before), while an enabled asset card's "Owned by <name>" keeps
  the player's colour. Both are cards you pick; the question file asks which way they should go.
- A card that can't be picked now fades the name in its owner line with the rest of the card.

## Open questions for the owner

- The war's name colour (above).
- Pickable cards: player's colour or the card's? `docs/work/questions/pickable-cards-name-colour.md`.

## Noticed, not fixed

- Exchange Courtiers' preparation line reads "for wren's wren's main character" (pre-existing: the target
  player is named twice).
- "wren rolls two dice against difficulty 3" in a plan's roll step is a plain name (listed in the item file).
- `WarNameText` first lost the space before "on" (Svelte trims whitespace at `{#if}` boundaries); the war band
  tests caught it, and `blockWhitespace.test.ts` guards the same shape.
