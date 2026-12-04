# Help follow-ups (2026-12-04)

Branch `claude/help-followups-1fd049`. Three owner rulings from testing #290 (the Help redraw), and the two answered owner questions from #291 deleted.

## What changed and why

- **Rankings example moved from Power to Knowledge.** "Your Power rank is 2, so a Power plan you attempt has difficulty 2" was true of one Power plan. Knowledge's plans (Seek Answers, Chronicle Histories) start from the player's own rank, so the example now uses Knowledge. `EXAMPLE_DIFFICULTY` is `viewAtStop({ playerID: YOU.id, category: 'knowledge', rank: 2, from: 'easy' })`. The caption is "Your Knowledge rank is 2, so a Knowledge plan you attempt has difficulty 2." The piece shows the KNO 2 chip at difficulty 2.
- **"status" may appear in the source file.** The unit test that banned the word from `HelpContent.svelte` is gone; the check that no tab's rendered text contains "status" stays. The ban had forced a copy of the shared `.status-word` recipe. That copy is removed: the Mar word in the dice roll line and the four asset type names now use `class="status-word"` from `shared/statusText.css` (the Mar word adds `.danger`). The look is unchanged: the new `.status-word` rules are the ones the two local copies had, and the before and after screenshots match by eye.
- **The six topic buttons are always two rows of three.** `.tabs` is a three-column grid at every width. The `@container (min-width: 400px)` rule that switched it to a one-row flex, and the `.tabs > .chip { flex-shrink: 0 }` rule that only served that row, are deleted. Nothing else queried `.help` as a container (the only other `@container` in the Help tree is the named `column` query in `AssetCardSelectable`), so `container-type: inline-size` on `.help` is deleted too. Its `.help` box is the same size before and after at the desktop widths checked.
- **Profile's "Send feedback" is a main button** (owner, 2026-12-04; its own commit). `docs/STYLE_GUIDE.md`'s "One main button per screen" rule now says a main button marks where the eye should go, and a screen may have more than one. Help's exception is gone with it. A play step still has its one main button. `profile_tables.spec.ts` asserted Join was Profile's only filled button; it now asserts Join and Send feedback.
- **Two answered owner questions deleted:** `docs/work/questions/retinue-no-device-reminder-words.md` (the owner keeps "Reminders are off. Enable in your Profile" for both states) and `docs/work/questions/reminder-row-stale-after-profile.md` (the row staying until a reload is accepted).

## How it was verified

Against this branch's own code, on a private server at `:8192` with its own database (`uneasy_claude_help_followups_1fd049`), not the `:8080` or `:8090` containers:

- `make check-fast`: passes (174 files, 3527 Vitest tests; lint, Go unit, svelte-check, and the hook and tracker checks).
- `make test-integration` on a second private database (`uneasy_claude_help_followups_1fd049_it`): see the PR for the result. No Go code changed; it was run because the house checklist asks for it.
- e2e, against `E2E_BASE_URL=http://localhost:8192`: `back_dismiss`, `sheet_swipe`, `table_shell`, `rankings_sheet`, 28 tests, all pass. After the Profile change, the specs that load `/profile` (`profile_tables`, `back_dismiss`, `page_cache`, `passkeys`, `connection_notice`) also pass: 20 tests, one of which was updated for the new rule and then rerun.
- Profile before and after at 375×812, the footer with the buttons (in the PR body).
- Proof the new tests bite: with `HelpContent.svelte` reverted to `main`, the two new tests fail ("lays the six topics out as two rows of three…" and "draws the Mar word and the asset types with the shared .status-word…"). They pass with the change.
- Screenshots, before and after (in the PR body): 375×812 Rankings, Dice scrolled to the roll line, Assets type rows; and 1600×1000 (Help column 408px, the width where the old container query flipped the row) on the Assets tab.

Not run: the lobby's inline Help (not the `?` sheet) was not screenshotted separately; the `.help` container change would only show there if a parent relied on its containment, and the e2e specs that open Help in the lobby passed. The `:8080` and `:8090` containers were not used at all.

## Behaviour changes to look at before merging

- Help's Rankings piece now reads Knowledge, not Power. Its caption and the rank chip change with it.
- Help's tab row is two rows of three at every width. At widths where the old layout was one row (Help column 400px or wider) the tabs are now two rows: this is the owner's ruling.
- The Mar word in Help's dice roll line and the asset type names now come from `.status-word`. The rendered look should not change.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing.
