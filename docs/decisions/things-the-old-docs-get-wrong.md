# Things the old docs get wrong

Worth knowing if you open `archive/`. As built:

- Routing is go-chi, not plain `net/http`, and migrations are golang-migrate, not goose. There's no `GOEXPERIMENT`. [ADR-001]
- There's no append-only event log. Reconnect catch-up fetches posts after an id. [ADR-003]
- Presence is app-wide per account, not per table. [PLANNING]
- The facilitator has none of the admin powers `PLANNING` and `DATA_MODEL` describe. Rows advance through game flow: the focus pass, the last plan on a row completing, the ending vote, and the finale. No player can force an advance.
- Table URLs use the numeric id, not the join code. [ACCOUNTS_SPEC]
- Delayed newcomers have a table of their own, not a `deferred_events` table, and are not plans: RULINGS, Make Introductions. [DATA_MODEL]
- Cost of battle has its own tables, despite `DATA_MODEL` saying it needs none.
- The phase specs' endpoint lists are unreliable, and Phase 4 misread the rules on main-character creation.
- `MAKE_DEMANDS_PLAN` decisions 8 and 9 are replaced by principle 9 and the audit.
- `LAYOUT_WIDTHS` gives 280 and 1040 in its body; 316 and 1070 are right.
- Plan status lines saying "uncommitted" are all stale.
