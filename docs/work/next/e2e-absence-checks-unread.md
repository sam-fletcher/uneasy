---
title: "Read the e2e absence checks added since mid-December"
order: 337
---

An absence check can pass for nothing: page B has not caught up, the thing was
never shown there, or the locator cannot match it.
[docs/development/e2e-tests.md](../../development/e2e-tests.md), "Waiting in a
spec", says how to write one that can fail.

**Read:** every check in the specs that existed, and had not yet been read,
when this item was filed. **Not read:** checks added after 2026-12-15 (commit
`909c82b46`) to other specs, except `chat_jump_lands`, read on 2026-12-17. The
numbers are added lines that match the count below.

- **First, the ones about votes, picks, rolls and hands:** `war_refusals` 14,
  `demand_hand` 10, `roll_lost_answers` 9, `shake_up_stale` 7,
  `shake_up_pick` 5, `propose_decree_refusals` 5, `roll_retry` 2,
  `propose_decree_lost_answer` 2, `roll_open_gap` 1.
- **Then:** `repeat_tap` 9, `record_edit` 7, `make_introductions` 6,
  `ended_game` 5, `step_handoff` 4, `chat_holes` 3, `draft_reconnect` 3,
  `spread_propaganda` 3, `centred_buttons` 2, `clandestinely_liaise` 2,
  `player_row` 2, `delay_reveal_follow_turn` 1, `exchange_courtiers` 1,
  `leverage_die_names` 1, `page_reload_failed` 1, `public_record` 1,
  `roll_footer` 1, `spread_rumors` 1.
- **The Profile's specs:** `profile_reminders` 29, `profile_errors` 14,
  `profile_notifications_off` 12, `profile_tables` 10, `profile_install` 8,
  `profile_push_state` 8.

**Count.** `git grep -n -E 'toHaveCount\(0\)|not\.toBeVisible\(|toBeHidden\(|not\.toContainText\(|not\.toHaveText\(|not\.toBeAttached\(' -- frontend/tests/e2e`
finds 908 lines in 92 files (2026-12-27).

**Fix only these:** page B is asserted absent but the last positive wait was on
page A; the thing was never shown on that page, so "gone" proves nothing; the
check looks for something narrower than its claim, or for something that cannot
match. The page's own heading or who-line changing is the best thing to wait on
(`stepHeading`, `expectWaitingOn`); `serverHasCaughtUp` with `watchFrames` when
nothing on screen changes. A hidden-information check that turns out to fail is
a possible leak: take it to the coordinator before touching the assertion.
