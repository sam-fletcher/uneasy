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
- **Never inside a copy (16 entries, listed in the guard with reasons):** routes (not the table page), chat, Help,
  Public Record, pane tabs, title bar, the profile page, the lobby. Chat's and the record's gold is fine.
- **Keep, annotated `/* copy-keeps: … */` (67 rules):** `glyph` (stars, dice, crowns, ticks, clocks, the
  barbute), `name` (a dummy's rank; a war's name, band and sheet title, red per Colour), `pick` (R16GreyB: a pick's frame/tick/chip words, `--color-you` and
  `--color-theirs`), `ink` (dark text on a gold fill), `mark` (Notice, per the Edges ruling; its words are
  greyed by `.notice-text` in app.css), `own` (the who-line, errors after one's own request, the viewer's
  own retinue and character counter), and `status` (below).
- **`status` (unclear, left as built):** words whose colour is their meaning: at-risk red, the orange
  difficulty figure, Make/Mar, a die's won/lost, "No notes", a card line's at-risk button,
  the Prologue's checklist/rise/take words. Filed as one question.

**The guard** (`lib/watchingColour.test.ts`, in the unit suite): scans every `.svelte` `<style>` and `.css`
file; a word-colour property whose value names a palette token or primitive step fails unless its line (or
the line above, or the rule's opening line) says `copy-keeps: <kind>`. Text tokens, `inherit`,
`currentColor`, and player-colour custom properties (`--player-*`, `--persona-color`) need nothing. It also
tests its own scanner (what it flags and ignores) and that the NEVER list names files that exist.
`docs/STYLE_GUIDE.md` and the `[data-watching]` comment in `app.css` point to it.

## What the audit found that the brief did not expect

1. **"Token pools" was gold because of placement, not a colour token.** Its `<section class="tokens-panel">`
   and the act tracker above it sat *outside* the `<div data-watching={copy}>` in `ShakeUpView.svelte`.
   `.sub-heading` already used `--color-text-gold`; the switch just didn't reach it. **Fixed in a second
   commit on the coordinator's ruling:** one more `<div data-watching={copy}>` around the screen's frame
   (act track, the rules disclosures with the Buffet's tabs, load error, token pools), without
   `copyGuard`, since the frame has no control that writes (disclosures and tabs are `aria-expanded` /
   `data-reads`, which the guard lets through anyway). It adds no box (`display: contents`). Markup change
   is the wrapper placement only. **Reviewed, then:** the token pools' roster is drawn as the screen
   player (`currentPlayerID={screenPlayerID}`), so the copied player's row says "You" and the order is the
   turn order, as on their own screen; the waiting clock still comes from the same waitees, so it is the
   same on every screen. `shakeUpCopy.test.ts`'s 1:1 comparison now starts at the frame (its rankings
   fixture was in the wrong category, so the roster was empty and the frame would have been compared
   empty); put the old prop back and 12 of its tests fail.
2. **The Prologue has no watcher's copy.** No `data-watching` in `PrologueView` or its stages, and
   nothing has built one yet (see "Noticed"). Its gold words are converted anyway, so a copy there later is
   free, but there are no Prologue copy screenshots to take.
3. The guard can't see **markup placement** (finding 1: a new element drawn outside a `data-watching` wrapper) or colours reached through an unknown custom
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

A watcher's Shake-Up copy now greys the frame too: the act track's labels (its gold underline stays, being
a border), the disclosure and tab labels, and "Token pools" with its counts, drawn as the copied player. The actor's own screen is
unchanged (before/after shots in the PR). Every other converted word is the same gold outside a copy.

## Open questions for the owner

`docs/work/questions/watcher-grey-status-words.md`: whether the `status` words go grey too.

## Noticed, not fixed

- **The Prologue has no watcher's copy, though two of its steps wait on one player while the rest watch.**
  `PrologueView`'s `prologueWaitingOn` names a single waitee in *choosing* (whose turn it is to choose a
  tile) and *place* (the top-ranked player orders the unranked ones on a track); in *declare* and *closing*
  it names everyone still not done. The page draws the step heading's grey only for the Shake-Up
  (`data-watching={game.phase === 'shake_up' && phaseHeading.watching}` in `table/[id]/+page.svelte`), and
  neither `PrologueView` nor its stages wrap anything in `data-watching`. So a watcher in the Prologue sees
  their own screen, in their own words, with a gold heading, where Round 16 says "every phase" gets the
  grey 1:1 copy. Likely the next item; it needs `heading.copyOf` threaded through the Prologue's stages the way
  `ShakeUpView` does (`screenPlayerID`, `copyGuard`). Several of the Prologue's gold words are already on
  `--color-text-gold` from this PR.
- `make vet` could not run here (golangci-lint lock held by another session).
