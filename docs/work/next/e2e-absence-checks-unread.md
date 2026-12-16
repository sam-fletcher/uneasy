---
title: "Read the e2e absence checks that were not read for the page-has-drawn shape"
order: 337
---

The PR that added `visitTable` (`frontend/tests/e2e/helpers.ts`) read the
absence checks that guard hidden information, plus the ones the scan below
flagged on a player's page. The rest were not read one by one. `visitTable` and
`reloadTable` already cover the "page never drew" shape for every table a spec
opens (and a lint rule keeps a new spec from using a plain `goto`). What is left is the other shape: an absence check on page B, straight
after the spec waited for something on page A, or right after an action, where
nothing shows page B has caught up (or ever showed the thing that should now be
gone).

**Count.** `git grep -n -E 'toHaveCount\(0\)|not\.toBeVisible\(|toBeHidden\(|not\.toContainText\(|not\.toHaveText\(|not\.toBeAttached\(' -- frontend/tests/e2e`
finds about 690 lines in 68 files (the first tally, at the PR's first version, was 620 in 62; the rest landed on `main` since).

**Not read** (everything not named in the PR's tally): `chat`, `retinue_pieces`,
`asset_peek`, `table_shell`, `host_festivity`, `chronicle_histories`, `scenes`,
`plan_rows`, `help_marks`, `finished_lines`, `rankings_sheet`, `tones_*`,
`seen_across_devices`, `lost_connection`, `connection_notice`, `prologue_copy`,
`seek_answers`, `claim_sheet_words` (two checks, lines 45 and 65), `chat_jump_lands`, `shake_up_title`, `shake_up_reconnect`, `views_reconnect` (landed on `main` after the tally), the rest of `propose_decree` (its carol check was fixed in the
PR) and the rest of `make_war`, `make_demands`, `propose_duel` and `shake_up`
outside the lines the PR names.

**What to look for in each.** One of these, and fix only those:
- page B is asserted absent but the last positive wait in the test was on page A;
- the thing was never shown on that page before, so "gone" proves nothing (a transition check needs the thing present first);
- the check looks for something narrower than the claim in its comment (the parting spec's `toHaveCount(0)` on a section that is always there).

**How to wait.** The page's own step heading or who-line changing is the best
signal (`stepHeading(page)`, `expectWaitingOn`); `serverHasCaughtUp` with
`watchFrames` when nothing on screen changes. A hidden-information check that
turns out to fail is a possible leak: take it to the coordinator before
touching the assertion.
