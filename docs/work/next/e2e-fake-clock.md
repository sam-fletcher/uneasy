---
title: "e2e: Playwright's fake clock in place of fixed sleeps"
order: 106
after: next/lint-prettier.md
---

The e2e specs wait with `page.waitForTimeout` in 43 places, about 70 s a
run (counts on 2026-12-06): `sheet_swipe` 9, `chat` 9, `seen_across_devices`
8 (`NOTHING_PUSHED_MS`, `BETWEEN_RETURNS_MS`), `connection_notice` 6,
`rankings_sheet` 4, `spread_rumors_secret_draft` 3,
`clandestinely_liaise_secret_text` 3, `tones_dot` 1.

`page.clock` (`install`, then `runFor` / `fastForward`) replaces a sleep
only where the thing being waited on is a timer **in the page**: a debounce,
an animation timeout, a reconnect back-off, the typing indicator. It cannot
replace a wait for the server or the WebSocket. Go through each site and
sort it into one of three:

1. **A page timer:** use the clock. The research named `chat.spec.ts` 754,
   759, 1505, 1565, 1586 and 1602, and `connection_notice.spec.ts` 126, 164
   and 320 as likely. Check each one.
2. **Waiting for something to appear:** use a web-first assertion
   (`expect(...).toBeVisible()`, `toHaveText`) with no sleep.
3. **Proving nothing happened** (`NOTHING_PUSHED_MS`): keep a real wait
   unless a server-side signal can stand in for it. Say which in the PR.

Install the clock before `goto` in the tests that use it, and only there:
a fake clock in a test that also waits on the server hangs. Done when each
converted spec passes 5 runs in a row against the e2e stack
(`test-worktree`), the PR lists every site with its category and the
seconds saved, and the nightly run on the PR passes. Open work, case by
case: Sonnet at high.
