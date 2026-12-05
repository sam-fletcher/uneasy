# Dice roll footer: the green done button, honest labels, "no dice left", Shake-Up leverage lasting

Item `roll-footer-done-and-no-dice-left` (deleted). Rulings: private DECISIONS, Screen anatomy, "Done, but
you can still change it"; RULINGS, Dice rolls (amended the same day). Client-only: no Go, no WebSocket event
and no payload changed.

## What changed and why

1. **Readied with dice left: the green button.** The grey "Unready" is now
   `action-btn primary done-btn active` reading "Ready ✓ (tap to add dice)", in the roll's own button row so
   it is full width. It still calls the same un-ready route, and it is pressable only while the player can
   still add a die. Its look comes from `shared/doneButton.css`, which `square-button-outlines` is
   restyling; this build adds only the class. (It has `primary` as well as `done-btn active`, as the
   Shake-Up's does, for the row's flex share; the three-class green rule wins over the fill.)
2. **"Rolled" is gone from the Shake-Up roll.** The roller's Ready rolls at once, so a readied roller is a
   disabled "…" for the moment before the finished line. Every main button on the roll now shows "…" while
   busy (the ruling says "every button shows" it; this panel's didn't).
3. **"Readying now rolls the dice." sits right under the main button**, not under the tally. Shown to a last
   non-roller; never on the Shake-Up.
4. **The roller's label:** "Ready" / "Commit and ready" while others owe, "Roll" / "Commit and roll" when
   theirs is the last Ready (and, for a commit, when no readied interferer could still commit: see below). It follows the participants live (`isLastToReady`), so it flips when anyone
   else readies or reopens. The roller gets no "Readying now…" line.
5. **No dice left: a grey copy, and the list says why.**
   - `lib/rollFooter.ts` is the one rule: `canAddDice` (mirrors the server's `playerCanCommit`),
     `rollRosterStatus` (the list's words) and `rollCopyOf` (whose screen a plan roll copies).
   - `MainEventView` wraps the roll in `<div data-watching use:copyGuard>` (as ShakeUpView does; no box) and
     hands the panel `currentPlayerID = rollCopyOf(...)` plus `copy`. The first waitee is
     `heading.copyOf`, the Shake-Up's own rule, so there is no second "first waitee" rule and the copy moves
     to the next waitee live when the first readies.
   - The copy is for a participant who is readied **and** can't commit, the actor included (RULINGS: no
     exemption). Readied with dice left keeps their own screen; a bystander who is no participant is
     drawn as before. Only the open leverage stage of a plan roll on an `await_dice_roll` row.
   - **The seam.** The viewer's client never has another player's draft or banked dice. In a copy the panel
     ignores the store that holds the viewer's own draft (side, assets, banked ids) and the viewer's banked
     dice, and the draft toggles check `copy` themselves. What shows is what the server broadcast: the
     committed dice, the other player's side (once set) and their ready.
   - The list: "interfere · no dice left" / "aid · no dice left" / "actor · no dice left" / "no dice left"
     (readied, no side). Same words on every screen.
6. **Shake-Up leverage lasts**, a line under LEVERAGE FROM YOUR RETINUE: Esteem "… for Knowledge and
   Power.", Knowledge "… for Power.", none in Power.

Also: the asset card's leverage tooltip said "Unready yourself to change your dice"; it now says "Tap Ready ✓
to add dice". Nothing else in `frontend/src`, `frontend/tests`, Help or the docs described "Unready" or
"Rolled" for the roll. `docs/STYLE_GUIDE.md`'s list of who shares `doneButton.css` doesn't mention the roll
yet; I left the guide to `square-button-outlines`, which is editing it.

## How it was verified

Against this branch's own server (`make build`, port 8161, private database):
- `make check-fast`: passed (Go unit, svelte-check, Vitest, tracker check). `make test-integration` was
  **not** run: no Go changed.
- New unit tests: `lib/rollFooter.test.ts`, `components/DiceRollPanel.test.ts` (green button, roller label,
  line placement, list words, copy shows no viewer draft, Shake-Up line), and `phases/rollCopy.test.ts`
  (MainEventView drawn from each seat). Proved to bite: dropping the copy's draft guard fails the copy tests;
  dropping the "readied and can't commit" test in `rollCopyOf` fails five.
- New e2e `tests/e2e/roll_footer.spec.ts` (two tests, three players in separate contexts): passes on this
  branch, **fails on `main`** (run against `:8080`).
- e2e run on this branch: roll_footer, play_steps, seek_answers, make_demands, shake_up, shake_up_copy,
  host_festivity, exchange_courtiers, propose_duel/decree, finished_lines: 97 passed.
- 375px before/after shots (`:8080` is `main`) of every screen the brief names.

Not run: the other e2e specs (the full suite), any desktop-width look, a real phone.

## Behaviour changes to look at before merging

- **Race for the last Ready.** Unchanged server-side (each Ready runs `maybeAutoResolve`). Two players
  racing each read "Ready"/"Pass" until the other's ready arrives; whoever lands second rolls, whatever the
  label said.
- **Opposing commit flips ready players back:** their screen is their own again with the main button (checked
  in the unit tests: no green once unready).
- **Stale tab on the old code** against the new server: sees "Unready", "Rolled" and the old sentence; the
  server routes are the same, so every button still works. No server or WebSocket change, so no Merge
  danger item.
- The copy's heading still reads the viewer's step ("Aid or interfere"), as every watcher's does, even when the
  screen drawn is the roller's.
- For the moment a tab has the roll's ready update but not yet the row state that names the waitee to copy,
  a readied player with no dice sees a disabled busy "…", never the old "Ready (nothing left to add)".
- A copy of a Make Demands winner who still owes a decision shows their reminder in place of Ready, as their own
  screen does: the held decisions are read for the player drawn, from the public plans.
- Every roll button shows "…" while busy (new for the plan roll).

## Open questions for the owner

None open. Both questions this build filed were answered on 2026-12-04 (recorded in DECISIONS, "Done, but you
can still change it"), and their files are deleted:
- A player who passed with no side and still holds assets reads **"passed"** in the list: kept. The client
  can't see others' banked dice, so a readied player whose only die is banked reads "no dice left": accepted.
- When the roller's commit would flip a readied interferer who could still commit back to unready (the server's
  `runAutoUnreadySweep`), the button reads **"Commit and ready"**, not "Commit and roll", with no extra line.
  "Could still commit" is `canAddDice`, so an interferer whose only die is banked is missed: accepted. A bare
  "Roll" is unchanged. (`aidCommitWouldUnready` in `lib/rollFooter.ts`.)
- The copy's heading still reads the viewer's step: fine as it is.

## Noticed, not fixed

- A viewer who is no participant of the roll (the roll seeds every player, so this is rare: a player who
  joined mid-roll, say) is drawn as today, with the main button and no copy. The brief said to leave it;
  if it looks odd beside the new copy it is its own piece of work.
- `make check-fast` prints a `deadcode` line for `ceremonyStore.pending` in `handler/passkeys.go`; not mine,
  and it doesn't fail the run.
