# Dev testing workflow

Manual UI testing usually means juggling several "players" at once. With
`UNEASY_DEV=1` (already set in `docker-compose.yml`) the server exposes a
few shortcuts that make this painless:

| Endpoint | Purpose |
|---|---|
| `POST /api/dev/login?username=foo` | Find or create the account `foo`, open a session, set the cookie. No code required. |
| `POST /api/dev/seed` | Create a game in a given phase (`main_event` / `shake_up` / `prologue_closing`) with named players, each holding one asset of every type. `prologue_closing` parks the game at the prologue's "The Stage is Set" step with no Public Record board yet (so an all-ready advance runs cleanly). Every seeded game (the Prologue's middle, below, excepted) also gets one sample law + rumor so the laws/rumors UI isn't blank — pass a `"laws"`/`"rumors"` array to override (`[]` for none). See the `DevSeed` doc comment for the body shape. **The middle of the Prologue:** `prologue_choosing` (`"round"` 1–3, default 1; `"claims"` 0 to players−1, default 1: the claims already made in that round, so the game is mid-round; earlier rounds are complete) and `prologue_last_claim` (round 3 with one claim left: that claim ranks the three tracks by points inside its own transaction and the game goes straight to the closing, whose scores `GET …/prologue/closing-state` serves). Both take `"players"` (2–5) and nothing else. They reach the state by running the real claim route over a fixed pick list (`devProloguePicks` in `handler/dev_prologue.go`; players claim in seat order), not by writing rows, so a rule change flows through the seed. Log in as each seated player with `/api/dev/login`. |
| `POST /api/dev/advance-row` | Jump a game's `current_row` — `{"plan_id":N}` (to that plan's row) or `{"game_id":N,"row":R}`. Lands you on a prepared plan's resolution row without clicking through the rows between; a pending plan there starts resolving at once. With `{"game_id":N,"advance_to":R}` it runs the real row advance instead, but skips the play-state gates, so it never opens the row 7 → 8 ending vote: for that, seed at row 7, play and end a scene, then pass focus (`ending_vote.spec.ts`). |
| `POST /api/dev/force-roll` | `{"roll_id":N,"outcome":"mar"}` (or `"make"`, or an exact `"result":K`) — force an open dice roll to a chosen outcome and resolve it through the real path. The dice are genuinely random, so without this the **mar** branch of every rolled plan — half of its resolution UI — can't be reached on demand. |
| `POST /api/dev/stick-roll` | `{"roll_id":N}` — leave an open leverage-stage roll as a failed settling leaves it: every participant ready, the roll still open, nobody waited on. The page then offers "Try the roll again" (a repeated ready, which settles it). Nothing resolves the roll; a spec cannot make a real server fail mid-settle, so this is the only way to see that screen. |
| `POST /api/dev/forget-choice` | `{"plan_id":N}` — take a resolving plan's recorded make/mar choice back out, leaving the dice settled and the choice to make: a plan whose roll settled on a server from before the choice was recorded by itself (Seek Answers at a result of 0). A spec cannot reach that state against one server. |
| `POST /api/dev/crown` | `{"game_id":N,"player_id":N}` — seat a monarch at a seeded table the way the Prologue's title claim does: a new peer ("The Crown") owned by that player, bearing the monarch title, with the throne-established gate tripped. Broadcast live and posted to the log. For testing a table with a reigning monarch (Propose Decree's signatory and council). |
| `POST /api/dev/take-asset` | `{"asset_id":N,"player_id":N}` — move an asset to a player the way a plan's take does (secret visibility, `asset.taken` log line, main-character gate). Players have no raw take route. |
| `POST /api/dev/tear-marginalia` | `{"asset_id":N,"position":1-4,"player_id":N}` — tear one marginalia the way a plan's break does (destroys the asset on the last one, logs it). Players have no raw tear route. |
| `POST /api/dev/delete-game` | `{"game_id":N}` — hard-delete a single game and all its data (cascade), leaving accounts and other games intact. The everyday cleanup tool. |
| `POST /api/dev/tables/{id}/assets` | Create an asset owned by the calling player, with one marginalia (`{asset_type, name, is_main_character?, marginalia: ["text"]}`), at any moment and outside any plan, which no player can do. Tests use it to seed a board play would not reach. The app never calls it. |
| `POST /api/dev/assets/{assetId}/leverage` | Leverage an asset the caller owns with no roll behind it, the way a roll's commit does (posts the usual `asset.leveraged` line). Refuses an already-leveraged or destroyed asset. Tests only. |

`force-roll` works *with* the production resolution path rather than around
it: it pre-sets the die faces (`rollAndCancelDice` keeps a face that is
already set — the same hook Propose Duel's bout dice use), then runs the real
stage machine, so `roll.resolved`, the chat post, `applyAutoChoiceOnRoll` and
the row-state recompute all fire and a watching browser updates live. It
refuses what it can't deliver: a mar at difficulty 1 without an explicit
`"result":0`, a result above the actor's dice count, a result of 0 without at
least as many interference dice as actor dice, a roll already resolved, or a Shake-Up roll (ready that as
its roller instead, `POST /api/rolls/{id}/ready` with `{"is_ready":true}`). Note
that it overwrites *every* face on the roll, and that it can't reach a Propose
Duel's final roll (`DevForceRoll` in `handler/dev.go` says why): pick a duel's
bouts instead.

**In a Playwright spec**, `frontend/tests/e2e/helpers/prologue_claim.ts` is the one place a spec gets into the Prologue. `seedPrologueChoosing(names, {round, claims})` and `seedPrologueLastClaim(names)` (round 3 with one claim left: that claim ranks the tracks by points and the game goes straight to the closing) wrap the two seeds, and `seatPlayers` gives each seated player a logged-in browser context. For a table whose picks the spec chooses, `openPrologue` makes one the way players do and `claimTurns(gameID, seats, count, picks?)` claims in turn. It keeps its place on each seat (`Seat.claimed`), so a second call carries on rather than re-picking a claimed tile. `claimTile` is one claim, and `expectedOutcomes` reads the make/take/ANY rule from `src/lib/prologue/choosing.ts` (`slotOutcome`), so the browser side has one copy of it. Prefer them to a new claim driver. A few specs keep an inline claim on purpose, because they assert on its exact texts or timing (`prologue_slots.spec.ts`, `prologue_claim.spec.ts`); a spec that does not should use the helper. `claimTile` does not advance `Seat.claimed`, so a spec that mixes it with a later `claimTurns` starts that call from the wrong place in the pick list.

There is deliberately **no** "wipe everything" endpoint: that was too easy
to fire by accident. To wipe your entire local dev database (always
manually, never via an AI tool), use:
`docker exec uneasy-db-1 psql -U uneasy -d uneasy -c "TRUNCATE accounts, games RESTART IDENTITY CASCADE;"`
— or `docker compose down -v` for a full volume reset (note: that also drops
`uneasy_test`, which the init script then recreates on the next `up`).

These routes are only mounted when `UNEASY_DEV=1`, so production binaries
will 404 on them.

## Slowing the database to production's pace

A laptop's database answers in a millisecond, so two moves that overlap in production (each made of
about 18 round trips at about 25ms) never overlap on your machine, and a race that needs time can't
show. Start the server with `UNEASY_DB_TRIP_DELAY=25ms` (any Go duration) and every statement waits
that long before it goes to the database. Statements sent together are held together, so a fan-out
or a batch costs one round trip, as it does in production. It works under `UNEASY_DEV=1` or `DEV_MODE=true`
only: the production server's tracer only watches for database failures, so the variable does
nothing there
(`TestDBTripDelayIsDevOnly`). A delay that is empty or not a duration means none.
It delays queries and batches only: opening a connection, preparing a statement and
pgx's ping of an idle connection run at laptop speed, so it can't time a cold start.

```bash
UNEASY_DEV=1 UNEASY_DB_TRIP_DELAY=25ms PORT=<port> DATABASE_URL=... ./server
```

The same tracer, with a fixed 20ms, is `slowTracer` in `handler/handoff_trip_budget_integration_test.go`.
The `db trace` log line's `db_ms` includes the delay.

## A quick note on POST vs GET

The dev endpoints are `POST`, not `GET`. Typing a URL into the browser's
address bar always sends a `GET`, so visiting
`http://localhost:8080/api/dev/login?username=alice` directly will return
`405 Method Not Allowed` (or 404). You need to actually issue a `POST`.
The two easiest ways are shown below — pick whichever you prefer.

## Running multiple players in parallel

Each browser profile (Chrome incognito window, Firefox container tab, or
a different browser entirely) is its own cookie jar, so each can hold a
different player's session.

To check live sync between two players, use a Playwright spec with one browser
context per player. To check how a state draws for each player, it is faster
to drive the state over the API with curl, one cookie jar per player, and shoot
each player's view with `shot.mjs` (below).

**Option A — from the browser's DevTools console (recommended).**
This is the most convenient way, because the cookie the server sets in
the response is automatically stored by the browser you're already using.

1. Open the browser profile you want to be "alice."
2. Navigate to `http://localhost:8080` (any page on that origin works —
   the cookie is scoped to the origin, not the path).
3. Open DevTools (`Cmd+Option+I` on macOS) and click the **Console** tab.
4. Paste and run:

   ```js
   await fetch('/api/dev/login?username=alice', { method: 'POST' });
   ```

   You should see a `Response` object logged with `status: 200`. The
   session cookie is now set in this profile.
5. Navigate to `http://localhost:8080/profile`. You should be logged in
   as alice.

Repeat in a second profile/incognito window with `username=bob`. Now you
have two browsers logged in as different players. Create a table in
alice's window, copy the join code, join it from bob's.

**Option B — from a terminal with curl.**
Useful for scripting, but slightly more steps because you have to move
the cookie into the browser yourself:

```bash
curl -X POST -c cookies.txt http://localhost:8080/api/dev/login?username=alice
```

`-X POST` sets the method; `-c cookies.txt` saves the response cookies
to a file. Open `cookies.txt` and find the `session` (or similar) cookie
value, then in your browser's DevTools go to **Application → Cookies →
http://localhost:8080** and add it manually. Option A is almost always
faster.

## Logging in normally

The dev shortcut bypasses the code check, but the regular sign-up /
login flow at `/signup` and `/login` still works in dev. Use it when
you're testing the auth UI itself; use the dev shortcut when you just
need a session and don't care which one.


## Driving a plan to its resolution (`cmd/plandriver`)

Setting a plan's *resolution* up by hand is a dozen requests, and each plan
wants a different prepare payload. `plandriver` does it one way for all
twelve, so two people looking at the same plan see the same board.

```bash
go run ./cmd/plandriver setup make_demands -force mar
go run ./cmd/plandriver setup chronicle_histories
go run ./cmd/plandriver force 301 mar     # once a pre-roll plan has a roll
go run ./cmd/plandriver cleanup 301
```

It seeds a three-player main-event game, logs everyone in, prepares the plan
with the fields that plan actually validates, fast-forwards the record to its
row, and prints the table URL.

Make Demands opens a narration first (the demander says why they want control;
its code's "pre-roll" means the leverage and keep-or-change windows on the target
plan), and `setup -force` completes it with a stock line (`demand-narrate`), so
`-force` still reaches a forced roll in one command; without `-force` it is left at
the narration. The other eleven open a pre-roll step first and have no dice yet:
drive that step — through the UI, or over the plan's own extra routes
(`sp-cast-roll`, `sr-cast-roll`, `seek-cast-roll`, …) — then run `force`. Make War and
Clandestinely Liaise have no row at all until their simultaneous delay reveal
is answered. The tool says which kind you got.

A few things it encodes so you don't rediscover them:

- **Preparing a plan auto-passes focus** to the next player, and only the
  focus player may prepare. That is why Make Demands takes two turns: one
  player lays down a target plan (handing focus on), the next demands it. A
  raw `advance-row` does *not* rotate focus.
- **Each preparer plays a placeholder scene first.** The server opens
  `prepare-plan` and `refresh-assets` only once the turn's scene is over, as in
  play, so the tool sets and ends one scene per preparer before it prepares.
  Any script of your own that prepares from a fresh seed must do the same (POST
  `/scenes` with a `situation`, then `/end-scene` with a `record_line`).
- Exchange Courtiers needs **both** `target_player_id` and `target_asset_id`.
- A dev-seeded retinue holds exactly one peer — the main character — so
  peer-targeting plans trip the MC-replacement gate unless you add one. The
  tool warns when it has had to fall back to an MC.

## Shots of many plan states, before and after

To show that a change draws nothing new (a refactor, a split panel), or what a
layout change does across many plans, shoot the same games with both builds:

- **Two builds, one database.** Build `main` (or the branch's start) and the
  branch, run both servers on different ports against **one** private database
  (the `test-worktree` skill), and seed through one of them only. Two databases
  give two different games, with different dice, ids and text; one gives shots
  you can compare byte for byte. A live preparation mirror needs a fresh game
  per run, because drafts are never stored.
- **A throwaway spec does the driving.** Write `frontend/tests/e2e/zz_shots.spec.ts`
  on the e2e helpers (`seedHFGame`, `seedMD`, `seedDuel`, `seedLiaise`,
  `rolledCH`, …), with a `snap(page, label)` per state, and run it once per
  build with `E2E_BASE_URL` pointing at each server; a mode switch (seed, then
  snap) and a list of the seeded games keep the two runs on the same games. The
  other plans' pre-roll and make or mar states come from `cmd/plandriver setup`,
  the plan's own cast-roll route and `force-roll`. Move the spec out of
  `tests/e2e/` before your last spec runs, and stage files by name.
- **The Play pane scrolls inside the shell,** so `fullPage: true` cuts it at the
  tab bar. In `snap`, find the scrolling ancestor of `.plan-panel`, grow the
  viewport by its `scrollHeight - clientHeight`, shoot, then restore it.
- **Compare markup as well as pixels.** The Play pane's HTML, with the
  `svelte-*` hash classes and comments stripped, is the stronger proof. Mask the
  header (the top 115px at 375px) in a pixel compare: the player strip's edge
  fade can differ between two shots of the same build.
- **Measure gaps instead of eyeing them.** In the same `snap`, list consecutive
  sibling sections (`.choices-section`, `.plan-form`, …) with
  `next.top - prev.bottom`.
- **A Play-pane check misses global CSS.** When a change moves a rule from a
  component's `<style>` into a shared `.css` file, grep the class across
  `frontend/src` and shoot the other screens that use it (see
  [Shared components](../style/components/README.md)).
- **A contact sheet needs no image tools:** an HTML page of `<img>` pairs,
  screenshotted with Chromium as a JPEG, keeps a PR attachment small.

## The styleguide (`/dev/styleguide`)

Every token and shared component, in each state, on one page: open
<http://localhost:8080/dev/styleguide> (or the same path on any server). It needs no
login and no seeded game, and it ships to production unlinked. Use it to check a
shared piece at 375px and at desktop width, and to see which piece already does the
job before writing new CSS. See
[style/components/styleguide-page.md](../style/components/styleguide-page.md) for how
it stays true.

## Screenshotting a table as a given player (`frontend/tests/shot.mjs`)

The session cookie is per-origin, so one browser is one player: seeing what
*another* player sees means logging in again, which replaces the cookie in
every tab at once. Each run of `shot.mjs` launches its own Chromium with its
own cookie jar instead, so any number can run at once and nobody becomes
anybody else.

```bash
cd frontend
node tests/shot.mjs --game 331 --as alice --label sp-01-mar-options
node tests/shot.mjs --game 331 --as bob   --label sp-01-bob-view --width 1280
node tests/shot.mjs --game 331 --as carol --text-only
node tests/shot.mjs --game 331 --as bob   --label sp-01-first-screen --viewport-only
```

Writes `<out>/<label>.png` (full page, 375px wide by default — mobile first;
`--viewport-only` takes just the window, 375×812 unless `--width` and
`--height` say otherwise) and prints the page's visible text and any console errors. The text is
usually enough to tell which state you landed in.

`--click <text>` is available for client-side UI state (expanding a section,
opening an overlay). Anything the server records should be driven over the
API instead: every run starts from a fresh context, so a click sequence would
be replayed — and re-submitted — each time.

Needs the Chromium binary (`npx playwright install chromium`, the same
one-off the e2e suite needs).

## Example: jumping to Plan preparation

In the console: 

```js
// 1. Become alice in THIS window
await fetch('/api/dev/login?username=alice', { method: 'POST' });

// 2. Seed a 2-player main-event game (each player gets one asset of every type)
await (await fetch('/api/dev/seed', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ phase: 'main_event', players: ['alice', 'bob'] })
})).json();   // ← note the game_id it logs

// 3. Jump that game to a resolution row
await (await fetch('/api/dev/advance-row', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ game_id: 1, row: 9 })   // or { plan_id: N }
})).json();
```

