# Errors

`docs/style/errors.md` has the rules. The reasons behind them:

- **No toast.** The diagnosed problem was errors rendering too far from their control, and a toast moves them further. [ERROR_HANDLING]
- **No sweep of the 139 call sites.** The defects lived in about eight places. [ERROR_HANDLING]
- **`.error-text` and `.res-error` stay separate,** because merging reopens the unscoped `.muted` collision. [ERROR_HANDLING]
- **Client errors aren't auto-reported to Discord.** Transport failures are noise, 500s are already logged, 4xx is the app working, and reports would spend the player's feedback budget. One narrow slice, render-boundary crashes, is reported to its own endpoint and table (owner, 2026-11-26). [ERROR_HANDLING]
- **A request that is both malformed and out of turn answers 400, not 409 (owner, 2026-12-03).** Routes that decide under the plan's row lock read and validate the body before the state guards. The old order needed the plan read twice, unlocked and then locked, and that shape hid the bugs PRs #233 and #237 fixed. The UI never sends such a request. A stale tab's request is well-formed and still gets its 409.
