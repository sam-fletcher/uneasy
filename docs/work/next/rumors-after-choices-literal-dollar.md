---
title: "Spread Rumors: two hide-source strings show a literal $<PlayerName …/>"
order: 90
---

`plans/rumors/AfterChoices.svelte` lines 205 and 214 build strings in a JS expression that contain
`$<PlayerName {players} id={scene.shelterID} />`. A string can't render a component, so a stand-in
(and the label of the asset picker) reads the markup as text instead of a name. Use
`playerName(players, scene.shelterID)` in the strings, as `ExchangeCourtiersPanel`'s `acceptClause`
does, or restructure the two lines as template markup. Test with `plans/standInFixture.ts`.

**Model:** Haiku, high effort; it is settled work.
