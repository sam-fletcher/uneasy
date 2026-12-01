---
title: "Preparing a plan: a help row for the whole stage replaces “Projected rankings ›”; no mark on a pick that changes nothing"
order: 84
after: next/rankings-sheet.md
---

**Ruled 2026-12-01** on the private canvas, page `r15`, boards `R15-56-help-shut`,
`R15-57-help-open` and `R15-43-mark-none`; the private decisions file, "Screen anatomy" → "Rankings"
(and its amendment to "Preparing a plan").

- **Remove** the "Projected rankings ›" row and its placeholder sheet from `PlanPanel.svelte`. The
  rankings now open from the title bar's podium, so this waits for `rankings-sheet`.
- **Add** a `shared/HelpDisclosure` in its place, above the plans, shut by default, titled
  "How preparing a plan works". Shown while an update is ahead (rows 1–12); from row 13 there are no
  marks and the rank changes paragraph would be wrong. The wording, as ruled (the row numbers are the
  game's, not variables, except where marked):

  > **Prepare or refresh.** Prepare one plan, or refresh your leveraged assets so they can be used
  > again. The higher the row number, the more you can refresh.
  >
  > **Delay.** The number beside each plan is how many rows until it resolves.
  >
  > **Blocking.** Once you prepare a plan, players ranked below you in its category can't prepare it.
  > It stays blocked until every plan in that category has been prepared and the ranks update.
  >
  > **Rank changes.** Ranks update after rows 4, 8 and 12. Each plan you prepare gains you one rank in
  > its category, but another player who prepares a plan listed higher in that category can still
  > climb past you.
  >
  > Tap [the podium glyph, inline] at the top right to see how the ranks will change.
  >
  > *(a legend, no heading, smaller and secondary)*
  > ↑ You'll gain a rank (two arrows: more than one)
  > ↓ You're already losing a rank, and this plan won't help
  > = You'll keep the rank you'd otherwise lose

  Use `RankMark` for the legend's glyphs and the podium drawing inline. Style the body as the other
  help bodies are (e.g. `PrologueHelp`); the board's deep-gold leads are a suggestion. The app never says "token", "track" or "sheet"
  to players; keep it that way.
- **Rank mark, one case** (the answered question): where preparing the plan leaves your rank exactly
  where your already-prepared plans take it, and that is a climb, show **no** mark (today it shows ↑).
  In `rankMarkFor` (`handler/ranking_projection.go`): `with == without && with < current` → none.
  "Falls even so" (`with == without > current`) stays ↓. Add the case to the projection's unit tests.
- **Two arrows mean "more than one place"** everywhere: update `RankMark.svelte`'s header comment
  ("a double ↑ for two places"); `rankMarkName` already counts the places.

Suggested model: Haiku (all settled; the server change is one `case`). Done looks like: at 375px on
row 3 the plan page has no › row and a shut "How preparing a plan works" row above the plans; opened,
it reads as above with the three marks drawn; a player whose prepared Chronicle Histories already
climbs them sees no mark on the other Knowledge plans; on row 13 the help row is gone.
