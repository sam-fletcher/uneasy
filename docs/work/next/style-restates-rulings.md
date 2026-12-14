---
title: "Trim the style passages that restate a screen-anatomy ruling's reasons"
order: 370
---

Found while giving each visual rule one home (the PR that added `make docs-check`).
The rule, now in `docs/STYLE_GUIDE.md` and `docs/decisions/screen-anatomy/README.md`:
`docs/style/` holds values and recipes as built and links to the ruling for its
reason; the ruling holds the reason and what lost. That PR collapsed the motion
rules, the clock's colours and the marks, and fixed every copy that disagreed with
the code. These passages agree with their rulings but still restate the reasons
or rejected options at length, so the two will drift:

- `docs/style/layout-widths.md`, the gutter bullet: the history and research from
  `foundations.md` (the gutter, 2026-12-09) and `tighter-names-and-the-title-bars-edge.md`.
- `docs/style/colour.md`, "The accepted cost" and the paragraph on a copy's
  buttons: the argument from `several-players-acting.md`.
- `docs/style/components/player-row.md`: the Tones row's dot (from
  `public-record-and-chat.md`) and online presence (the reasons the green ring went).
- `docs/style/components/recipes.md`: the connection warning (from
  `the-shell-and-the-unread-dots.md`) and the Secondary and Done buttons (from
  `the-square-buttons.md`).
- `docs/STYLE_GUIDE.md`, the chevrons: from `inside-a-step.md`.
- `docs/style/components/play-steps.md`: the who-line's wrapping example, the set
  piece's "bends three rules", and the finished lines' reasons, near-copies of
  `inside-a-step.md`.

For each, keep what is built (values, tokens, components, the test a builder
applies) and replace the reasoning with a link to the ruling's file. Change no
ruling. Where a copy turns out to disagree with the code, the code says what is
built; if the code departs from the ruling, file a question instead.

Also noticed, in the rulings themselves, and not fixed there because a ruling's
text stays as ruled:

- `concepts-where-theyre-met.md` and `laws-rumors-and-tones-while-writing.md` cite
  "the 44px rule (Foundations)", but `foundations.md` has no such bullet; the 44px
  touch target is in the style guide's tokens table. A dated note on each could
  point there.
- `asset-peeks.md` calls the inline asset name "the one exemption from 44px";
  two more were ruled later (the "?" marks and the "Laws, rumors and tones" link).
- `several-players-acting.md` mentions "11px shapes"; `PlayerShape` never draws
  below 12px.
