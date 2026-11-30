---
title: "Inline text: the names in strings that are still plain"
order: 68
---

The first pass reshaped the places this item used to list (its note is
`docs/work/notes/inline-names-in-strings-06372c.md`). The tools now exist, so each left-over is a small
job: `OptionCard` / `FormField` / `CardPicker` take a snippet for a string prop, `EndsNote` takes children,
`CardPicker`'s `showOwner` draws "Owned by <name>", and `<SlotText>` (`lib/slotText.ts`: `{slot}` or `{p12}`)
draws a sentence a `.ts` builder wrote. "Inline text" in `docs/STYLE_GUIDE.md` says which to use. Still plain:

- **War's join choices** (`lib/warText.ts` `joinChoices`, `components/plans/war/WarStatus.svelte`): the chip
  "Join otto", the main button "Join otto’s side", the cost sentence and the side heading "otto’s side" are
  strings. `sideLeader` / `nameList` return names; a slot per leader would do.
- **Difficulty reasons** (`lib/plans/difficulty.ts`, drawn by `DifficultyMeter`'s `reason` string): "wren’s
  status on the power track…", "otto outranks wren on power by 1". `lib/planRows.ts` already splits its reasons
  into parts (`ReasonPart`, `ReasonText.svelte`); difficulty could do the same or use slots.
- **`DiceRollPanel`** takes a `playerNameMap` (id to string) and builds its roster and roll lines from it; so do
  `MainCharacterChoicePanel` (the waiting names) and `MainEventView`'s `heldDecisions` ("how many of otto’s
  assets go onto the roll"). Pass `players` and draw `<PlayerName>`.
- **"wren rolls two dice against difficulty 3"**, the plain name in a plan's roll step headline.

Not a job: `aria-label`s stay plain strings (assistive tech reads text, not colour), so `PlayerRow`'s and
`StandingsRecap`'s are done.

Keep to the table: names in their colour (no shape inside a sentence), assets italic in the colour around them,
"you" and "your" plain, the control's colour inside a button or chip.
