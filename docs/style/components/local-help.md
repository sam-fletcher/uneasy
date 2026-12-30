# Local help

Two help surfaces, two jobs. `HelpContent` (the global **?** panel) teaches **the game** — read once,
browsed later. `shared/HelpDisclosure.svelte` teaches **one step**, sitting on the play
screen right above the control it is about, collapsed by default.

Reach for a disclosure when a step needs rules a new player can't infer from
the controls, and those rules would otherwise push the controls themselves
off the first screen. Live in two places today: the prologue's choosing step
(`prologue/PrologueHelp.svelte`) and scene setup.

`HelpDisclosure` is a `ChecklistRow` (`action="expand"`, `glyph="help"`), so the
row, its caret, the closing line that moves under the body and the lack of any
box or fill are the shared recipe, drawn once. **Every explainer is this one
component**: the "?" in deep gold says "how this works" before the words are
read, and matches the Help button's "?". Its title is main text (the lobby
primer's gold title went in Round 7; the "?" says it now). The "?" marks an
explainer: a `HelpDisclosure`, or a navigate row that opens the Help panel (the
lobby's "Skim the basic rules"). A disclosure that is not an explainer keeps its
own kind glyph, or none; a test fails if a row asks `ChecklistRow` for the "?"
directly, bar those two. `Buffet` ("What can happen?") wraps
it. Change the recipe in `tapRow.css` or `RowMark`, which every row uses.

The lobby does not inline the whole-game help: its "Skim the basic rules" row is
a `ChecklistRow` with `action="navigate"` that opens the same sheet as the header
"?" (`openHelp()` in `#lib/sheets/helpPanel.svelte`), its subtitle saying where Help
lives. An arrow, because it opens a panel elsewhere.

- **Give it a unique `id`.** It's the `aria-controls` target and two
  disclosures can be mounted at once.
- **Title it as the question the player would ask** — "How the rankings
  work", not "Rankings".
- **The body is your markup, so style it yourself.** The component only owns
  the frame and the body's flow (a flex column with a gap, and `margin: 0` on
  your paragraphs). It cannot reach your prose otherwise: the body carries
  the *caller's* scope class.
- **Don't restate the panel below it.** A disclosure that repeats the
  control's own copy just makes the reader check twice.
- **Show it to watchers too** — don't gate it on whose turn it is (owner
  ruling, 2026-08-09). The best moment to learn how a step works is while
  someone else takes it, with nothing to fill in and no turn to lose. That
  means writing copy the whole table can read: a body that only ever says
  "you decide…" about controls a watcher can't touch is a sign the copy
  needs widening, not that the panel needs hiding. Where a screen mirrors
  someone else's controls (scene setup's read-only form), the disclosure is
  not disabled along with them — it is the one thing there a watcher can
  still operate.
