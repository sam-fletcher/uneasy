---
title: "May the homepage's drawing of paper notecards keep its italic handwriting and its shadows?"
checked: "The private decisions file: Screen anatomy's inline-text rulings ('Italic means an asset and nothing else', with exceptions only for an asset's own card title and text fields) and its shadow rule; docs/style/colour.md 'Only sheets cast shadows' and its note that a component goes straight to a palette primitive only for a true one-off. Sharing's poster entry (2026-12-07) draws the cards with italic notes and shadows, but the poster is an image outside the app, which those rules don't cover. None says whether a drawing inside the app may break them."
---

The homepage now shows a version of the share poster below the sign-in form
(`frontend/src/lib/components/home/HomePitch.svelte`). Its paper notecards
depart from three of the app's UI rules, on the grounds that they are a
picture of paper, not UI:

- **Italic.** The notes in the cards' margins and the secret on the back of the
  queen's card are italic, as handwriting, as on the poster. The app's rule is
  that italic means an asset's name and nothing else. `inlineText.test.ts`
  lists the pitch as a named exception. The sentence under the cards is
  upright, unlike the poster's.
- **Shadows.** The cards cast shadows, so they read as objects lying on a
  table. The style guide says only sheets cast shadows.
- **Colours.** The paper and ink are palette primitives (`--parchment-*`,
  `--neutral-*`, `--red-500`) rather than semantic tokens, since no role in the
  palette is "a notecard". The style guide allows this for a true one-off.

The choice for each: keep it as an exception for this drawing, or bring the
drawing into line. Upright notes would read as printed labels rather than
handwriting, and flat cards would read as boxes on the page.
