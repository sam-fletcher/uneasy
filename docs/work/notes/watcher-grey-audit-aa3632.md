# Watcher's grey copy: audit and guard (claude/watcher-grey-audit-aa3632)

Asked for directly by the owner on 2026-12-03 (no tracker item): "Token pools" was still gold in a
watcher's Shake-Up copy, after "Leverage from your retinue" had the same bug the day before. They want
the colour-to-grey conversion guaranteed mechanically.

## What changed and why

**The audit.** Every `color`, `fill`, `-webkit-text-fill-color` and `caret-color` rule in a component
`<style>` or shared CSS that takes its value from anything but a text token: 135 rules. Classified:

- **Words to fix (gold):** the Prologue (`PrologueView` `.sheet-name`, `.choice-name`; `ClosingStage`
  `.sub-heading`; `TrackBoard` `.col-label`; `ClaimChoiceModal` `h3`, `.step-marker`, `.step-title`;
  `PrologueHelp` `h4`), `modalShell.css` `.sheet-title`, and the Shake-Up's `.act.current`. All now
  `--color-text-gold`, the same gold outside a copy (`pieces.test.ts` asserted the old token; updated).
- **Never inside a copy (9 entries, listed in the guard with reasons):** routes, chat, Help,
  Public Record, pane tabs, title bar, the profile page, the lobby. Chat's and the record's gold is fine.
- **Keep, annotated `/* copy-keeps: … */` (67 rules):** `glyph` (stars, dice, crowns, ticks, clocks, the
  barbute), `name` (a dummy's rank), `pick` (R16GreyB: a pick's frame/tick/chip words, `--color-you` and
  `--color-theirs`), `ink` (dark text on a gold fill), `mark` (Notice, per the Edges ruling; its words are
  greyed by `.notice-text` in app.css), `own` (the who-line, errors after one's own request, the viewer's
  own retinue and character counter), and `status` (below).
- **`status` (unclear, left as built):** words whose colour is their meaning: at-risk red, the orange
  difficulty figure, Make/Mar, a die's won/lost, a war's red, "No notes", a card line's at-risk button,
  the Prologue's checklist/rise/take words. Filed as one question.

**The guard** (`lib/watchingColour.test.ts`, in the unit suite): scans every `.svelte` `<style>` and `.css`
file; a word-colour property whose value names a palette token or primitive step fails unless its line (or
the line above, or the rule's opening line) says `copy-keeps: <kind>`. Text tokens, `inherit`,
`currentColor`, and player-colour custom properties (`--player-*`, `--persona-color`) need nothing. It also
tests its own scanner (what it flags and ignores) and that the NEVER list names files that exist.
`docs/STYLE_GUIDE.md` and the `[data-watching]` comment in `app.css` point to it.

## What the audit found that the brief did not expect

1. **"Token pools" is gold because of placement, not a colour token.** Its `<section class="tokens-panel">`
   (and the act tracker above it) sit *outside* the `<div data-watching={copy}>` in `ShakeUpView.svelte`
   ("The roster above and the rules disclosures are the same for everyone, so they stay outside it").
   `.sub-heading` already uses `--color-text-gold`; the switch just doesn't reach it. A computed-colour
   check as a watcher confirms it is still `rgb(200,169,110)`. No stylesheet change can fix it, and the brief
   keeps me out of that file's markup (the Shake-Up reaction-gate session is editing it), so I left it and
   filed it as the second half of the question. The fix is one wrapper element around the heading.
2. **The Prologue has no watcher's copy.** No `data-watching` in `PrologueView` or its stages, and
   Round 16's own text doesn't build one. Its gold words are converted anyway, so a copy there later is
   free, but there are no Prologue copy screenshots to take.
3. The guard can't see **markup placement** (finding 1) or colours reached through an unknown custom
   property (`color: var(--some-local)`); both are accepted gaps.

## How it was verified

Against this branch's own build (`make build`, server on :8177, private database
`uneasy_claude_watcher_grey_audit_aa3632`, dropped afterwards):

- `make check-frontend` and `make test-frontend-unit` (166 files, 3305 tests) pass; `make tracker-check`
  passes. `make vet` (golangci-lint) was refused here because another session's lint run held the lock; no
  Go changed, and CI runs it. Integration suite not run: no Go or SQL change.
- **The guard bites:** put `ClosingStage`'s `.sub-heading` back to `--color-accent`; the test failed naming
  `ClosingStage.svelte:527`; restored, green.
- **Playwright**, 29 tests on my server: `shake_up`, `shake_up_copy`, `prologue_claim`, `prologue_screens`,
  `rankings_sheet`, `sheet_swipe`, `start_prologue`: all pass.
- **The actor's own screen is unchanged.** Computed colour as the actor on the seeded Prologue closing
  (`.sub-heading`) and Shake-Up (`.act.current`) equals `--color-accent`, `rgb(200, 169, 110)`, as before:
  the two tokens are both `--gold-400`. No pixel is meant to change, so there are no before/after pairs of
  changed words: nothing renders differently. After shots are in the PR.
- **An empirical audit of the copies:** a script that lists every text node inside `[data-watching='true']`
  by computed colour, on a Shake-Up copy (roll step), a Seek Answers resolution copy, and a preparation/scene
  setup copy. Every colour that isn't the two greys was a player name or one of the `status` cases above
  (the red at-risk count, the orange difficulty figure). Not run: a Make War, a Duel or a Make Demands copy.

## Behaviour changes to look at before merging

None visible: every converted word is the same gold outside a copy and none of them is inside one today.

## Open questions for the owner

`docs/work/questions/watcher-grey-status-words.md`: whether the `status` words go grey too, and whether
the Shake-Up's "Token pools" heading joins the copy.

## Noticed, not fixed

- "Token pools" and the act tracker sit outside the Shake-Up copy's wrapper (above); needs a markup change
  in `ShakeUpView.svelte` after the reaction-gate session lands.
- `make vet` could not run here (golangci-lint lock held by another session).
