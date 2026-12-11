# No "Make main character" before the Main Event

## What changed and why

The owner ruled (2026-12-11, "Out-of-turn actions", "Before the Main Event the star isn't offered at all") that in the lobby and the Prologue the "Make main character" control is hidden, not shown and then refused: there's no reason to change before play, it sits badly with Titles (the title goes on the main character), and hiding it flattens the learning curve and removes a footgun. The server already refuses the swap there (`phase_not_main_event`), so this is client-only.

- `mainCharacterSwap.ts`: new `mainCharacterOffered(phase)`: true for `main_event`, `shake_up` and `ended`; false for the lobby, the Prologue and an unknown phase.
- `RetinueView.svelte`: a new `phase` prop; the button's `{#if}` also asks `mainCharacterOffered(phase)`. It does **not** use `prologueRound`, which is null at the Prologue's closing step too.
- `routes/table/[id]/+page.svelte`: passes `phase={game?.phase ?? null}` (the page already holds the game; no fetch).
- From the Main Event on, nothing changes: the button shows, and a tap outside the window still gives "You can change main character during scenes and plan preparation." The closed-window line itself stays: the Shake-Up and the end still need it.

## How it was verified

- `make check-fast` passes.
- Unit (`retinuePieces.test.ts`): `mainCharacterOffered` is false for lobby/prologue/null/undefined and true for main_event/shake_up/ended; a source guard pins the button's `{#if}` to `mainCharacterOffered(phase)` (not `prologueRound`) and the page's `phase={game?.phase ?? null}`. **A shut card draws no foot under `svelte/server`** (no DOM to open it), so the unit suite cannot render the button itself; the rendered check is the e2e below. Each assertion proved to bite with `make bite` (function returns true; gate removed; page prop removed).
- e2e against a private server built from this branch (:8192, private database `uneasy_claude_serene_wing_f1fd10`): all of `retinue_pieces.spec.ts` passes (13 tests), including two new ones: a spare peer's open card in `prologue_choosing` and in `prologue_closing` has Rename but no "Make main character". The existing Shake-Up test still sees the button and the closed-window line. Those two new tests fail against a build with the gate forced open (:8193).
- 375px before/after of a Prologue player's retinue with a spare peer, same game on the same database, two builds (see the PR).
- Not run: `make test-integration` (no Go change), the full e2e suite, a real phone.

## Behaviour changes to look at before merging

- In the lobby and the Prologue, a player's non-main peer card has no star line any more. A game already mid-Prologue at deploy time loses the button on its next load of the page; nothing it could do there worked anyway (the server refused).
- The lobby: the retinue sheet is the same component, so the button is hidden there too (the ruling names both). I did not look at a lobby screenshot; a lobby has no peers to promote anyway.

## Open questions for the owner

None.

## Noticed, not fixed

- A shut asset card draws no foot under `svelte/server`, so retinue foot controls can't be asserted in the unit suite; a test-only way to open a card (a prop) wasn't worth adding for one assertion.
