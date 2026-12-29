# Recurring bug shapes: tests

Fixtures, seeds, masks, dev shortcuts and e2e specs. The other parts are listed in [Recurring bug shapes](recurring-bug-shapes.md).

- **A fixture that breaks an invariant can pass for the wrong reason.** About 259 plan tests ran with a second main character per player. [notes/seed-one-mc] Move a seeded rank with `pinRank`, or a player holds two.
- **A seed that skips the real endpoint tests the state, not the path.** The old Shake-Up roll route failed on every call and no test noticed. Mount every route a plan exposes. [SHAKEUP_OVERHAUL, MAKE_DEMANDS_AUDIT]
- **Every authority gate needs a reject test and an allow test.** [FACILITATOR_POWERS_AUDIT]
- **Test a hidden-information mask on the HTTP response the other seat receives,** not only on the view function. [notes/duel-hidden-info]
- **A one-on-one fixture hides multi-party paths.** A 2v2 test caught surrendered opponents still being charged. [TESTABILITY]
- **Seeds stay direct database writes that mirror the real transitions.** Playing forward is reserved for one or two reality-check journeys. Snapshots drift from the schema. [TESTABILITY]
- **A dev shortcut that sets state directly skips side effects.** Use the dev advance mode, which runs the production loop. It bypasses the ending-vote gate, so finale tests must set the mode. [FACILITATOR_POWERS_AUDIT, ENDGAME]
- **Forcing dice can't steer a duel;** steer it through the bouts (`DevForceRoll` says why). [PLAN_UX_AUDIT]
- **An e2e spec that finds an element by its copy breaks when the copy changes.** Renaming a label is a test change. [LOBBY]
- **Check a port's database before a setup run.** One session wrote into a sibling's. [notes/festivity-rulings]
- **A test named for one viewer renders another,** so it passes on the old code. Check the rendered viewer, not the test's title. [#111, retro 2026-11-23]
