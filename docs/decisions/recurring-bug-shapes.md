# Recurring bug shapes

These predicted most of the audit's findings, so check for them first.

**Server and rules**

- **One path hardened, its sibling forgotten.** The duel masked stake dice but not bout rows. The roll-scoped leverage route skipped a check its sibling had. When you fix a route, check every sibling touching the same data. [FINDINGS, SHAKEUP_OVERHAUL]
- **Two readers of one rule drift.** Make them call one function, as `planOverflowOutcome` does. [ENDGAME]
- **A failed read answered as "no such row".** `if err != nil` after a query, then 404, 403 or "signed out": the client treats it as an ordinary answer and says nothing. Only `pgx.ErrNoRows` means no row; pass the error to `respondLookup`, `lookupStatus` or `lookupErr` (`handler/read_failed.go`). `failed_read_guard_test.go` catches the common forms, not a dropped error or a helper that answers false.
- **A failed read answered as "less".** `dice, _ := q.ListDiceByRoll(...)`, then 200: the client replaces what it shows with the answer, so a roll, its dice or an asset's notes vanish with nothing said. A list or count the client takes as the whole truth fails the request: `respondReadFailed` (`handler/read_failed.go`). After a write has committed, a 500 would say the move failed, so announce what was read and leave out what wasn't (`loadAssetEnriched`; the client merges `asset.updated`). No guard sees a dropped error.
- **A guard on a route the UI never calls leaves the bug in place.** Liaise's redelay goes through the generic reveal route. [notes/plan-soft-locks]
- **A completion gate must never read a column written only by the act it gates.** That deadlocked Make Demands. The common case is `plans.result`: `SetPlanResult` writes it in the same statement that marks the plan resolved, so it is nil for every check that runs while a plan resolves. Read the roll, or the outcome the plan keeps in its `resolution_data`. [MAKE_DEMANDS_AUDIT D1]
- **A plan with no post-roll pick must opt into `AutoApplyChoiceOnRoll`,** or its outcome is never recorded. [MAKE_DEMANDS_AUDIT D8]
- **Don't assume a plan has a roll.** Most target types create theirs later or never, and one plan can carry many. [MAKE_DEMANDS_AUDIT D2]
- **A window that holds a roll needs three parts:** a persisted decided flag, a row kind naming the chooser, and an unready seed. [MAKE_DEMANDS_AUDIT D5]
- **A branch that finishes a step by writing NULL without advancing strands the game.** [PROLOGUE_CLOSING]
- **A new gate flag in `resolution_data` is false on every plan already past that gate when it deploys,** so those plans are stuck in front of a step they finished. Derive the gate from durable signals too: the plan's roll exists, or its choices are committed (Seek Answers' `pre_roll_done`, `seek/shared.ts`).
- **A table that belongs to a game cascades every foreign key,** not only the one to `games`: `TestGameOwnedForeignKeys_Cascade` fails on one that doesn't.
- **A nested child and a resolving parent:** a "first resolving plan" picker chooses the parent. Festivity's nested duel never showed for this reason. [notes/festivity-rulings]
- **Any window where someone other than the preparer chooses needs its own waitee,** and it can last days. [PLAN_RESOLUTION_TECH_DEBT]
- **A literal rank-1 lookup breaks when rank 1 is a dummy.** Tokens swap with the nearest real player above (RULINGS, Plans in general, "Rankings"). [PROLOGUE_RANKING_UI, UNIT_TEST_TASK]
- **Rank versus status:** difficulty uses rank when the subject is the actor and status (6 minus rank) when it's the target. They give opposite results. [UNIT_TEST_TASK]
- **Raw effect helpers post nothing.** `breakMarginalia` and friends broadcast but don't log, so the caller must. The log fails in three shapes: no post, a post missing the public part, or a role where a name belongs. [notes/pass-log-completeness]
- **A scan must visit everything that still holds a timer,** or games that ended mid-wait ping forever. [NOTIFICATIONS]
- **pgx encodes a nil slice as NULL, and `NULL != ALL(...)` is never true.** Pass an empty non-nil slice. [NOTIFICATIONS]
- **In a PATCH body, JSON null and a missing field both decode to nil.** [NOTIFICATIONS]
- **Comments drift from guards.** Trust the guard. Plan bodies drift from status blocks too. [FACILITATOR_POWERS_AUDIT, LAYOUT_WIDTHS]

**Client**

- **A slow fetch can land after the WebSocket patch and roll the panel back.** Fixed with a per-plan sequence number. [notes/e2e-main-fixes]
- **A read of a whole list can land after the socket's events and put the list back.** The page replaced `assets` wholesale from `listAssets` (the resync, `refreshPlans`) while `asset.leveraged` patched one asset at a time, so an answer the server gave before carol's leverage, delivered after it, un-leveraged her assets and the roll's "no dice left" line never came back. Judge the answer where it is assigned, not where it lands (the page's other reads hold the assignment back, and events keep coming): per item, whatever the socket changed since the read went out keeps the screen's copy and the rest comes from the answer (`lib/assetReads.ts`), and of two reads in flight the newest-started wins. Still open, same shape: the banked dice, the plan tokens, the visible secrets, the public record's rows and the laws, rumors, treaties and players that come in `/state` (`docs/work/next/whole-list-reads-answer-out-of-order.md`). The same goes for a request's own answer carrying a roll that the socket has already brought, fresher: the cast's answer put the roller's page back at the vote, so it goes through `castRollAnswer`, which drops it for a roll the socket announced or that is on screen. Pin each with `route` holding the answer back (`roll_held_reads.spec.ts`).
- **A fetch can also land before the socket says the same thing, and take a step away alone:** the two are separate connections. A read that writes what the step on screen is drawn from (plans, the turn scene, the wars) goes through the hand-off gate (`lib/handOff.ts`, `read`), never straight to the page.
- **A row state that opens a step drawn from reads of its own is applied before they are in.** The war's hold (`await_battle_cost`, a surrender claim) draws from the wars the page reads apart, and its panel from its own read and its own chunk, so the heading stood over nothing, then "Loading…", then the casus belli alone. The gate holds such a row state until the page has read what it needs (`readAhead` in `lib/handOff.ts`; the page's resync asks the same), and a panel is seeded from what the page already holds (`ctx.wars`). A step that holds the row **never leaves because a read of the list failed**: the takeover draws from the last list that loaded (`gateWars`), and only the band and its sheet follow a failed list.
- **A step that closes in several messages shows its middle.** A delay vote's last face sends the faces turned up, then the plan's row, then the row state: the vote's panel was drawn as the faces, then as the war with no vote, under the vote's heading. The gate holds the plan's placement and the read that finds the vote closed (`endsVote`). Hold every message and read that changes what the step is drawn from, not only the one that ends it.
- **A `{#key}` on whose copy it is wipes the viewer's own move drawn inside it.** A copy is the first waiting player's screen, rebuilt when that player changes, and the viewer's own optional move (a war's Join pick and its half-made payment) sits in the same panel. Key only the copy and leave the viewer's move outside the key (`MakeWarPanel`'s `copyOfKey`). A pick that outlives the change must still be checked against what the change did (`BattleCostForm` drops a note that was torn). Hold the row state back until after the viewer's tap to see it. **Before you narrow or remove a `{#key}`, list what the remount did besides resetting picks:** it forced a fresh read of the panel's own state (a tab that slept has no events to replay), cleared errors and busy flags, and made a late answer from a gone control land nowhere. The war panel now re-reads when whose copy it changes, clears and guards the copy's errors (`reportFor`), and draws the viewer's own errors beside the viewer's move.
- **A changed vote is a second broadcast for one player,** so merge by player id. [ENDGAME]
- **An optimistic append of something the server also broadcasts must dedup by id.** Otherwise the echo makes two rows with one id, the keyed `{#each}` throws `each_key_duplicate`, and that block freezes until a reload (DiceRollPanel's `addDie`). For per-item events, append with a dedup rather than refetching the list: overlapping refetches overwrite each other.
- **A WebSocket message carries no sender id,** so a client can't tell its own echo from another player's edit, and rapid optimistic writes replay themselves. Coalesce writes of a whole value and ignore your own echoes while a write is in flight, remembering what you sent so another player's edit still earns one catch-up fetch, as `lib/toneWrites.ts` does; on an error, resync from the server rather than rolling back.
- **A request that answers after the screen has moved on.** A chat fetch sent for one window of posts applied its answer to whichever window was up when it came back, and a "Loading…" chip or flag could outlive the request nobody wanted. Say which question the answer must pass: a tap that replaces what is shown asks "am I still the latest tap?" (`chooseWindow`), a request that adds to it asks "is that still what is on screen?" (`watchWindow`); both in `lib/chatFeed.ts`. Test the older request answering last, and first, and its failing. A dropped answer must also give back what it was holding (a busy flag, a spinner) and report no error.
- **An effect that reads and writes the same state re-triggers and aborts.** Seed under `untrack`. [DRAFT_PEERS]
- **Svelte trims whitespace at `{#if}` and `{#each}` boundaries.** "difficultyby 3" came from this; a guard test covers same-line cases. [notes/panel-polish]
- **A prop named `state` breaks every `$state` rune in the file.** `npm run check` fails it (`store_rune_conflict`). [LOBBY]
- **`{@html}` output carries no scoping class,** so styles need `:global` under a scoped parent. [CHAT_VISUAL_HIERARCHY S4]
- **A hover fill sticks after a tap.** Wrap hover in a hover-capable media query. [COLOR_ROLES]
- **A banner that sets a fill must set its ink.** Only looking at 375px caught 1.1:1 contrast. [MAKE_DEMANDS_AUDIT D6]
- **The global dark-theme rule styles `input`, not `textarea`.** [FEEDBACK_AND_RESET]
- **Unicode symbols used as marks come from whichever font carries them,** so marks ship as SVG. [LOG_MARKS]
- **A draft in a `CardPicker` needs a synthetic id from its random id, never its list position,** or another guest's claim re-points a pending pick. [as built]
- **`playerColor(undefined)` returns a real player's colour.** Only `playerColorByID` greys an unowned card. [as built]
- **State moved into a child that an `{#if}` can unmount is lost when it unmounts.** A draft, a pick or typed text belongs at the level that stays mounted for the whole step. It hit #81, #84, #86, #89 and #115; #119's review checked it move by move. [retro 2026-11-23]
- **Copy that names who acts or who receives forgets the Make Demands stand-in and the keep-assets winner.** "You" to a stand-in, "goes to the preparer" when a keep-assets winner receives it. It hit #107, #111, #114, #115 and #118, once twice in one panel. Render every such line with both. [retro 2026-11-23]
- **A test named for one viewer renders another,** so it passes on the old code. Check the rendered viewer, not the test's title. [#111, retro 2026-11-23]
- **Internal option keys must never reach the UI or log.** A display table is the only route from key to words. [READONLY_TIERS_ROUND2]

**Tests**

- **A fixture that breaks an invariant can pass for the wrong reason.** About 259 plan tests ran with a second main character per player. [notes/seed-one-mc]
- **A seed that skips the real endpoint tests the state, not the path.** The old Shake-Up roll route failed on every call and no test noticed. Mount every route a plan exposes. [SHAKEUP_OVERHAUL, MAKE_DEMANDS_AUDIT]
- **Every authority gate needs a reject test and an allow test.** [FACILITATOR_POWERS_AUDIT]
- **Test a hidden-information mask on the HTTP response the other seat receives,** not only on the view function. [notes/duel-hidden-info]
- **A one-on-one fixture hides multi-party paths.** A 2v2 test caught surrendered opponents still being charged. [TESTABILITY]
- **Seeds stay direct database writes that mirror the real transitions.** Playing forward is reserved for one or two reality-check journeys. Snapshots drift from the schema. [TESTABILITY]
- **A dev shortcut that sets state directly skips side effects.** Use the dev advance mode, which runs the production loop. It bypasses the ending-vote gate, so finale tests must set the mode. [FACILITATOR_POWERS_AUDIT, ENDGAME]
- **Forcing dice can't steer a duel;** steer it through the bouts (`DevForceRoll` says why). [PLAN_UX_AUDIT]
- **An e2e spec that finds an element by its copy breaks when the copy changes.** Renaming a label is a test change. [LOBBY]
- **Check a port's database before a setup run.** One session wrote into a sibling's. [notes/festivity-rulings]
