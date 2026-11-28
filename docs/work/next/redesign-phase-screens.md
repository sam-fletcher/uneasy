---
title: "Redesign: the lobby, Shake-Up, ending vote and end"
order: 51
---

**Starts after `redesign-prologue`,** whose recap component the end screen reuses.

The owner signed off these screens with the Prologue's, on 2026-11-28. The boards are on the private
design canvas, in Round 8. Its link and the rulings are in the private decisions file, in the
"Screens outside a plan" block under "Screen anatomy". Build from these boards:

| Board | Screen |
|---|---|
| `R8LobbyHost`, `R8LobbyGuest`, `R8LobbyAlone` | the lobby |
| `R8ShakeAnnounce`, `R8ShakeReact` | the Shake-Up |
| `R8ShakeActs` (option B, and the record pips with a piece's corner) | the act track and the record's pips |
| `R8VoteProposed` | the ending vote |
| `R8EndedTable` | the end |

What changes, in short:

- **One heading per screen,** drawn by the table page's who-line and heading. Delete the headings
  the views draw themselves: "Shake-Up", "How does the game end?" under the who-line's "How will the
  game end?", "Game Over" and "Final Rankings", and the lobby's "Is everyone here?" and "You're
  seated…".

  | Screen | Heading |
  |---|---|
  | Lobby, one seat filled | "Gather the table", under "Waiting on 1 more player" |
  | Lobby, then | "Start the Prologue" |
  | Shake-Up | "Roll for tokens", "Spend a token", "React to the spend" or "Commit the spend" |
  | Ending vote | "How will the game end?" |
  | The end | "Final standings", with **no** who-line |

- **Say it once.** These go:
  - the vote's "Still waiting on …" line;
  - "Your tokens: N" (the token pools show it);
  - the act track's step word ("SPENDING").
- **The act track:** a finished act carries a tick, so "done" doesn't rest on colour.
- **Order by the decision.** On the Shake-Up: the act track, then "About the Shake-Up" and "What can
  happen?", both shut, even in the first act. Then the token pools, then the options and the main
  button.
- **The end screen** is "Final standings", one line, then the Prologue closing's recap component
  with the final board. Nothing is sorted by total, and nothing is renumbered: the dummies' ranks
  are simply empty.
- **The at-risk triangle leaves the player chips** once the game has ended.
- **The lobby primer's title** is main text, like every "how this works" row.
- **The Public Record's E/K/P pips** take a piece's corner at the same size (`PublicRecord.svelte`):
  a filled circle is now reserved for status dots.

**Files:** `phases/LobbyView.svelte`, `phases/ShakeUpView.svelte`, `EndgameVotePanel.svelte`,
`phases/EndedView.svelte`, `lib/waitingOn.ts`, the lobby and end-of-game parts of
`routes/table/[id]/+page.svelte`, `table/PlayerRow.svelte` (the at-risk mark only) and the pips in
`PublicRecord.svelte`.

**Done when:** the PR has screenshots at 375px of each screen, as a watcher and on your move,
compared with the boards. The dev seed reaches the Shake-Up and the vote directly; play the
Shake-Up out over the API to reach the end (`docs/DEVELOPMENT.md`).
