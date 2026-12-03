# make-demands-draft-taken-a752a7 — hand-over note

Branch `claude/make-demands-draft-taken-a752a7`. Built from `next/make-demands-draft-taken-cards.md`
(ruled 2026-12-02), which is deleted in this branch. Frontend only; no server change.

## What changed and why

The draft's list keeps all four options. Before, a picker at 2 of 4 saw the two still open and a count, and
the watchers' "Taken by" cards had already gone (PR #205), so nobody could see who held which option. Now:

- `demand/shared.ts`: `demandScene` gains `draftCards`, one entry per option in the draft's fixed order. A taken
  option is `{disabled: true, takenBy: <player id>}`; an untaken one is the view `optionViews` already gives it.
  `optionViews` and `allRemainingInert` are unchanged and still look at the untaken cards only.
- `demand/DraftPicker.svelte`: draws `draftCards`. A taken card is an `<OptionCard>` with `selected theirs disabled`
  (native `disabled`, so it is not tappable): the grey "someone else's pick" look from the style guide, with the
  option's description and a `reason` line "Taken by <name>". The name is `<PlayerName label>`, so the other
  player's shape comes first. When the screen's own player took it, the line reads "Taken by you" (plain words,
  no shape). A watcher's copy is drawn as the copied picker, so "you" is that picker, as the Round 16 rule asks.
- The "N of 4 picked." line is **kept**. The cards now say who holds what, but the count is still the quick read
  beside them, and it costs one line.

## How it was verified

Against this worktree's own code, unless noted.

- **Unit, new file** `demand/DraftPicker.test.ts` (10 cases): four cards in draft order at 2 of 4; taken ones
  disabled and `theirs`; each taken card draws its description; "Taken by <name>" with the shape; "Taken by you"
  for the screen's own pick and for a copy's picker; a copy's markup equals the picker's; "pick whichever" only
  when every *untaken* card is inert (with a taken inert card and a live untaken one it does not show).
  **Shown failing before the change:** 7 of 10 failed on the unchanged component. The 3 that passed were the
  no-picks case, the Pick button case and "pick whichever" over untaken cards, which already held.
- **Unit, edited:** `MakeDemandsPanel.test.ts` ("the taken option gone from the board" is now "kept on the board,
  greyed, saying who took it"); `planPanelsC.test.ts`, two assertions in the Make Demands draft block (control
  leverage is taken by alice: it now stays on the board, disabled, "Taken by alice", on the picker and the copy).
  Both were red on this change and green after it.
- `make check-fast` (full): exit 0. Covers lint, `go vet`, deadcode, Go unit, svelte-check (0 errors, 0 warnings),
  the 3108 frontend unit tests in 156 files, and the hook and tooling suites.
- **e2e, private server** (`E2E_BASE_URL` on a worktree server, private database
  `uneasy_claude_make_demands_draft_taken_a752a7`, dropped afterwards): `make_demands.spec.ts` and `reaim.spec.ts`,
  22 of 22 pass. The two draft tests I changed are in that run: "the draft: duds are greyed..." (four cards, and
  the taken control leverage named "Taken by <first>") and "the draft draws no finished line..." (every page keeps
  four cards; "Taken by you" on first's pick, "Taken by <second>" on second's).
- **375px screenshots** (worktree server, private database, seek_answers target, three players):
  - the picker at 0 of 4 (no taken card; the inert options greyed as before);
  - the picker at 2 of 4 (taken control leverage "Taken by ▲ eli"; taken perform steps "Taken by you");
  - the watcher's copy of the picker at 2 of 4, for the other draft party, who is waiting on dana;
  - the picker at 3 of 4 (last pick: "Taken by you" on eli's own, "Taken by ◆ dana" on dana's two);
  - a bystander's copy at 3 of 4.
- **Not run:** `make test-integration`. No Go or server file changed, so there is nothing server-side for it to
  test. The private database used for e2e was dropped afterwards.

## Behaviour changes to look at before merging

- A picker's list now shows all four cards at every pick count, not only the open ones. Taken ones are disabled
  and say who took them. Watchers' copies show the same, so the "Taken by" line is back on the board.
- **Own pick is greyed too.** On the screen of the player who took an option, that card is the grey "theirs" look
  with a tick, not the gold selected look. The brief says "greyed" for every taken card; the gold look would read
  as a live selection on a card that can no longer be picked. Flagged as a question below.
- "Taken by you" is plain text with no shape; every other taker is `<PlayerName label>` (shape first).

## Open questions for the owner

- Should the picker's **own** taken option look like someone else's (grey, as built) or like a pick it made
  (gold, tick)? Built grey, because the card can't be picked again and gold reads as live. Easy to change in
  `DraftPicker.svelte` (`theirs`) if you want gold.
- Keep the "N of 4 picked." line now the cards say who took what? Kept; drop it if you'd rather the cards alone
  carry the count.

## Noticed, not fixed

- `planPanelsC.test.ts` is one of the shared `planPanels*` files. I edited two existing assertions in it and
  appended nothing; other sessions adding to it may need to rebase past those two lines.
