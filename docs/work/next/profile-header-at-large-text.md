---
title: "At large text sizes the Profile's top bar runs off the side, help button and all"
order: 110
---

On `/profile` at 375px, with the browser's default text size raised, the top bar (`.site-header` in `routes/+layout.svelte`: the title,
"The Book", "GitHub" and the "?" of "How to play & feedback") is wider than the screen. Its items neither wrap nor shrink. Everyone
who plays with large text meets it, on the page they come in by.

Measured on `main` in Chromium (2026-12-27), setting the browser's default font size one pixel at a time from 16 to 32, in a
375 by 812 window, with and without phone emulation:

| Text size | What is past the right edge |
|---|---|
| up to 143% (23px) | nothing |
| 150% (24px) | the "?" button, by 4px |
| 200% (32px) | the last 54px of "GitHub"; the "?" button entirely (it starts 62px past the edge) |

The page scrolls sideways (106px at 200%), so both can be reached by panning, but nothing says to, and the "?" is out of
sight until then. "The Book" also wraps onto two lines.

**Only the Profile.** It is the one page whose bar has a title. The same bar without one fits at every size on `/join/<code>`,
`/locked-out`, `/reset-password`, the style guide and a missing page, and a table's own title bar, whose buttons don't grow
with the text, fits too (one seeded main event).
The signed-out pages have no bar.

Not tried: Android's and iOS's own text-size settings, which scale a page differently.

**Done when** nothing in the bar is past the edge of a 320px screen at twice the text size, held by a browser spec.
