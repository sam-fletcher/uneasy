//go:build integration

// handler/log_coverage_board_integration_test.go — the runtime half of the
// "every board change posts to the action log" guard.
//
// log_coverage_test.go is the static half: it sees that a function calls a
// board-changing helper and also reaches a log emitter, but it can't tell
// whether the post sits on a branch that runs. This one watches the board
// itself. Every mutating request an integration test sends through serveGuarded
// is bracketed by two snapshots of the game's board; if the board moved and the
// system posts (action-log rows) the game gained don't account for each kind of
// change, the test fails and names what changed. Tests that apply an effect by
// calling a helper directly bracket the call with guardEffect, which runs the
// same check.
//
// # What a snapshot holds
//
//	assets      owner, is_destroyed, is_main_character, name
//	marginalia  position, text, title, is_torn (every asset's)
//	secrets     existence and is_revealed — never the text (hidden information)
//	rankings    which player holds which rank in each category (track positions)
//	laws        text, addendum, is_active
//	rumors      text, target asset, is_active
//	players     shake_up_tokens
//	plan_tokens which plan a player's token for a plan type sits on
//	banked_dice who holds a banked die, its source, whether it is spent
//	shake_up_spends  each Shake-Up spend (player, category, option, target)
//
// # What it deliberately leaves out
//
//   - player_cards: a player's dealt hand is private, and dealing it is setup,
//     not a story event.
//   - is_leveraged: a token that flips on every roll and refresh; the roll and
//     refresh routes narrate it themselves, and it isn't story.
//   - secret_visibility and secret text: who may read a secret is access, not
//     board; the text is gated, so the snapshot must never carry it.
//   - plans, dice rolls, wars, duels, scenes and games rows (current_row, phase):
//     they are the machinery, and each already posts through its own plan or
//     phase code. Board changes that machinery causes (a breakage, a transfer, a
//     rank swap) are caught here through the tables above.
//   - display_order and the rev counters on laws and rumors: reordering and
//     bookkeeping, not a change the table would be told about.
//
// # What counts as a log post
//
// A new scene_posts row with a system_code whose code is mapped to the kind of
// change in boardKindPosts. A player's chat message is the player talking, not
// the game recording what happened, so it doesn't satisfy the guard; neither does
// a post for something else the same request did (a plan's plan.resolving, a row
// advance, a phase change), so a missing asset post can't hide behind one.
// Posts in the prologue (current_row 0) and Shake-Up (14) are not dropped —
// logRow returns nil there, so the post lands unanchored — which means those
// phases need no special rule: a board change there must still post.
//
// # When a silent change is legitimate
//
// Add the route to silentBoardRoutes with the reason. The friction is intended,
// like logCoverageAllowed in log_coverage_test.go: the first person to hit the
// guard with a legitimate case has to say why it is one. A real gap that the
// owner hasn't ruled on yet goes in with a TODO(log-gap) reason, so the list of
// open gaps is greppable.

package handler

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"sort"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// silentBoardRoute is one allow-list entry. kinds narrows it to the listed
// snapshot kinds (asset, marginalia, secret, ranking, law, rumor); empty means
// the route may change anything silently.
type silentBoardRoute struct {
	reason string
	kinds  []string
}

// silentBoardRoutes lists the requests that may change the board without a log
// post, keyed "METHOD /path" with numeric segments written {id} (see
// boardRouteKey). Every entry says why.
//
// Direct-call effects (guardEffect) are keyed "EFFECT name".
var silentBoardRoutes = map[string]silentBoardRoute{
	"EFFECT breakAsset": {
		kinds: []string{"marginalia"},
		reason: "breakAsset tears the marginalia and posts only the destruction it causes (asset.destroyed). " +
			"The marginalia.torn post belongs to each caller, which words it for its own plan or spend " +
			"(EmitMarginaliaTorn in make_war, spread_rumors, shake_up_effects, dev tear), so a test that calls the " +
			"helper bare sees the tear with no post. The request-level guard covers every caller.",
	},
}

// planNarration stands in boardKindPosts for the per-plan outcome posts
// ("plan.make_war", "plan.spread_rumors", …): the one post a plan writes to say
// what it did to the board. The plan's own bookkeeping posts (planBookkeeping)
// never count, which is the point: a missing asset post must not hide behind a
// plan.resolving or plan.resolved post from the same request.
const planNarration = "plan.<type>"

// planBookkeeping are the plan.* posts that mark where a plan is, not what it
// did. plan.declared, plan.prepared and plan.cancelled do account for a plan token (see
// boardKindPosts), and nothing else.
var planBookkeeping = []string{
	"plan.prepared", "plan.declared", "plan.resolving", "plan.resolved.make", "plan.resolved.mar", "plan.cancelled",
	"plan.finale_collapse",
	// The bare code EmitPlanResolved writes when a plan closes with no effect (fizzled)
	// and for any other outcome: it narrates nothing the plan did.
	"plan.resolved",
}

// boardKindPosts maps each kind of change the snapshot can see to the
// system_codes that may account for it. A pattern is an exact code, a family
// ("shake_up.*" matches any code under it) or planNarration. A request that
// changes the board needs, for every kind it changed, at least one new post that
// matches. Read the emitters in system_posts.go before adding to it: a code
// belongs here only if its post really narrates that kind of change, and every
// entry that is not obvious says why.
var boardKindPosts = map[string][]string{
	// The asset.* posts: create, destroy, take, rename, promote or step down.
	// asset.leveraged and asset.refreshed are left out: is_leveraged isn't in the
	// snapshot, so they never account for a change it can see.
	"asset": {
		"asset.created", "asset.destroyed", "asset.taken", "asset.renamed", "asset.main_character",
		planNarration, // a plan creates, takes and destroys assets and narrates it as one post
		// A Shake-Up spend narrates its own concrete effect in one post rather than
		// re-firing asset.* (system_posts.go, the "Shake-Up" section comment).
		"shake_up.committed",
		"lobby.joined", // a newcomer's main character arrives with them
	},
	"marginalia": {
		"marginalia.added", "marginalia.edited", "marginalia.torn",
		"asset.created", // a new asset is born with its title and opening marginalia
		planNarration,
		"shake_up.committed",
	},
	// A secret appearing or being revealed. Writing one posts secret.written (the
	// text is never in the post); breaking or taking one is a plan's doing.
	"secret": {"secret.written", planNarration},
	"ranking": {
		"ranking.*",             // the engrailed-line update
		"prologue.track_ranked", // the opening ranking of each track (closing_entered only marks the phase)
		"shake_up.committed",    // a Shake-Up spend that moves a rank
	},
	"law":   {"law.enacted", "law.edited", planNarration},
	"rumor": {"rumor.created", "rumor.edited", planNarration},
	// The Shake-Up token pool and the spends being weighed.
	"shake_up_tokens": {"shake_up.*", "lobby.joined"}, // a newcomer's empty pool
	"shake_up_spend":  {"shake_up.*"},
	// Where a player's token for a plan type sits: placed on preparing, taken off
	// when the plan falls through, or handed back with its whole sheet at an
	// engrailed line.
	"plan_token": {"plan.declared", "plan.prepared", "plan.cancelled", "ranking.cleared", planNarration},
	// A banked die is granted by a plan and spent by committing it to a roll.
	"banked_die": {"roll.commit", planNarration},
}

// postsAccountFor reports whether any of codes accounts for a change of kind.
func postsAccountFor(kind string, codes []string) bool {
	for _, code := range codes {
		for _, pattern := range boardKindPosts[kind] {
			if postMatches(pattern, code) {
				return true
			}
		}
	}
	return false
}

func postMatches(pattern, code string) bool {
	switch {
	case pattern == planNarration:
		return strings.HasPrefix(code, "plan.") && !slices.Contains(planBookkeeping, code)
	case strings.HasSuffix(pattern, ".*"):
		return strings.HasPrefix(code, strings.TrimSuffix(pattern, "*"))
	default:
		return pattern == code
	}
}

// boardRouteKey turns "POST /api/plans/12/fair-trade?x=1" into
// "POST /api/plans/{id}/fair-trade".
func boardRouteKey(method, path string) string {
	segs := strings.Split(path, "/")
	for i, s := range segs {
		if s != "" && strings.Trim(s, "0123456789") == "" {
			segs[i] = "{id}"
		}
	}
	return method + " " + strings.Join(segs, "/")
}

// boardRow is one entry in a snapshot: its identity and a fingerprint of the
// fields the guard cares about.
type boardRow struct {
	kind  string
	id    int64
	state string
}

// gameBoard is a game's board plus the number of system posts in its log.
type gameBoard struct {
	rows     map[string]boardRow // "kind#id"
	posts    int64               // how many system posts the game's log holds
	lastPost int64               // id of the newest of them, 0 if none
}

type boardSnapshot map[int64]*gameBoard

const boardSnapshotSQL = `
SELECT id AS game_id, 'game' AS kind, id, '' AS state FROM games
UNION ALL
SELECT game_id, 'asset', id, format('owner=%s destroyed=%s main_character=%s name=%s', owner_id, is_destroyed, is_main_character, name) FROM assets
UNION ALL
SELECT a.game_id, 'marginalia', m.id,
       format('asset=%s position=%s torn=%s title=%s text=%s', m.asset_id, m.position, m.is_torn, coalesce(m.title, ''), m.text)
  FROM marginalia m JOIN assets a ON a.id = m.asset_id
UNION ALL
SELECT a.game_id, 'secret', s.id, format('asset=%s revealed=%s', s.asset_id, s.is_revealed)
  FROM secrets s JOIN assets a ON a.id = s.asset_id
UNION ALL
SELECT game_id, 'ranking', id, format('player=%s category=%s rank=%s', coalesce(player_id::text, 'none'), category, rank) FROM rankings
UNION ALL
SELECT game_id, 'law', id, format('text=%s addendum=%s active=%s', text, coalesce(addendum, ''), is_active) FROM laws
UNION ALL
SELECT game_id, 'rumor', id, format('text=%s target_asset=%s active=%s', text, coalesce(target_asset_id::text, 'none'), is_active) FROM rumors
UNION ALL
SELECT game_id, 'shake_up_tokens', id, format('player=%s tokens=%s', id, shake_up_tokens) FROM players
UNION ALL
SELECT game_id, 'plan_token', id, format('plan_type=%s player=%s plan=%s', plan_type, player_id, plan_id) FROM plan_tokens
UNION ALL
SELECT game_id, 'banked_die', id, format('player=%s source=%s used=%s', player_id, source, used_at IS NOT NULL) FROM banked_dice
UNION ALL
SELECT game_id, 'shake_up_spend', id,
       format('player=%s category=%s option=%s asset=%s target_player=%s', player_id, category, option_key,
              coalesce(target_asset_id::text, 'none'), coalesce(target_player_id::text, 'none'))
  FROM shake_up_spends
UNION ALL
SELECT game_id, 'post', max(id), count(*)::text FROM scene_posts WHERE system_code IS NOT NULL GROUP BY game_id
`

func takeBoardSnapshot(ctx context.Context) (boardSnapshot, error) {
	rows, err := harnessPool.Query(ctx, boardSnapshotSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	snap := boardSnapshot{}
	for rows.Next() {
		var (
			gameID int64
			r      boardRow
		)
		if err := rows.Scan(&gameID, &r.kind, &r.id, &r.state); err != nil {
			return nil, err
		}
		g := snap[gameID]
		if g == nil {
			g = &gameBoard{rows: map[string]boardRow{}}
			snap[gameID] = g
		}
		if r.kind == "post" {
			_, _ = fmt.Sscan(r.state, &g.posts)
			g.lastPost = r.id
			continue
		}
		g.rows[fmt.Sprintf("%s#%d", r.kind, r.id)] = r
	}
	return snap, rows.Err()
}

// boardChange is one difference between two snapshots of a game.
type boardChange struct {
	kind string
	text string
}

// diffBoards lists what moved between before and after in the games both
// snapshots contain (a game created or deleted by the request is skipped).
func diffBoards(before, after boardSnapshot) map[int64][]boardChange {
	out := map[int64][]boardChange{}
	for gameID, b := range before {
		a, ok := after[gameID]
		if !ok {
			continue
		}
		var changes []boardChange
		for key, br := range b.rows {
			ar, still := a.rows[key]
			switch {
			case !still:
				changes = append(changes, boardChange{br.kind, fmt.Sprintf("%s removed (was %q)", key, br.state)})
			case ar.state != br.state:
				changes = append(
					changes,
					boardChange{br.kind, fmt.Sprintf("%s changed: %q -> %q", key, br.state, ar.state)},
				)
			}
		}
		for key, ar := range a.rows {
			if _, was := b.rows[key]; !was {
				changes = append(changes, boardChange{ar.kind, fmt.Sprintf("%s added (%q)", key, ar.state)})
			}
		}
		if len(changes) > 0 {
			sort.Slice(changes, func(i, j int) bool { return changes[i].text < changes[j].text })
			out[gameID] = changes
		}
	}
	return out
}

// newPostCodes lists the system_code of every system post the game gained after
// post id afterID, up to and including id upToID (the newest at the second
// snapshot), oldest first. The bound keeps a post written after the second
// snapshot from excusing a change.
func newPostCodes(ctx context.Context, gameID, afterID, upToID int64) ([]string, error) {
	rows, err := harnessPool.Query(ctx,
		`SELECT system_code FROM scene_posts
		  WHERE game_id = $1 AND system_code IS NOT NULL AND id > $2 AND id <= $3 ORDER BY id`,
		gameID, afterID, upToID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var codes []string
	for rows.Next() {
		var c string
		if err := rows.Scan(&c); err != nil {
			return nil, err
		}
		codes = append(codes, c)
	}
	return codes, rows.Err()
}

// guardedRequests counts the requests the guard has bracketed (diagnostics).
var guardedRequests atomic.Int64

// boardT is the slice of *testing.T the guard uses, so the guard's own test can
// watch it fail without failing itself. It has no FailNow on purpose: the guard
// may run on a goroutine, where stopping the test is not allowed.
type boardT interface {
	Helper()
	Errorf(format string, args ...any)
}

// serveGuarded is router.ServeHTTP plus the board guard. Every harness that
// sends a request as a player routes through it, so a mutating request that
// changes the board and posts nothing — or posts only something that doesn't
// account for the change — fails the test that sent it.
func serveGuarded(t boardT, router http.Handler, rec *httptest.ResponseRecorder, req *http.Request) {
	t.Helper()
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		router.ServeHTTP(rec, req)
		return
	}
	route := boardRouteKey(req.Method, req.URL.Path)
	guardBoard(t, route, func() string {
		router.ServeHTTP(rec, req)
		return fmt.Sprintf("%s (HTTP %d)", route, rec.Code)
	})
}

// guardEffect is the guard for a test that applies a game effect by calling the
// helper itself, so no request goes through serveGuarded (the Shake-Up, asset and
// plan-aftermath effect tests). It brackets fn with the same two snapshots and
// runs the same check, and returns fn's error. name says what fn does; it is the
// key an allow-list entry in silentBoardRoutes uses ("EFFECT " + name). Errorf
// only, never FailNow, so a caller on a goroutine stays safe.
func guardEffect(t boardT, name string, fn func() error) error {
	t.Helper()
	var err error
	guardBoard(t, "EFFECT "+name, func() string {
		err = fn()
		return "EFFECT " + name
	})
	return err
}

// guardBoard is the guard core: it
// snapshots the board, runs the action, snapshots again, and reports every
// change the posts the game gained do not account for. allowKey picks the
// silentBoardRoutes entry; run returns the label the failure names.
func guardBoard(t boardT, allowKey string, run func() string) {
	t.Helper()
	// A harness reaches here only after openTestDB, which sets harnessPool. If it
	// is nil the guard would silently do nothing, so report it. Errorf only, never
	// FailNow or require: a request may be sent from a goroutine.
	if harnessPool == nil {
		t.Errorf(
			"board guard: harnessPool is nil, so this would go unchecked; open the database with openTestDB first",
		)
		return
	}
	guardedRequests.Add(1)
	ctx := context.Background()
	before, err := takeBoardSnapshot(ctx)
	if err != nil {
		t.Errorf("board guard: snapshot before: %v", err)
		return
	}
	label := run()
	after, err := takeBoardSnapshot(ctx)
	if err != nil {
		t.Errorf("board guard: snapshot after: %v", err)
		return
	}

	allow, listed := silentBoardRoutes[allowKey]
	for gameID, changes := range diffBoards(before, after) {
		codes, err := newPostCodes(ctx, gameID, before[gameID].lastPost, after[gameID].lastPost)
		if err != nil {
			t.Errorf("board guard: reading the new posts of game %d: %v", gameID, err)
			continue
		}
		var unexplained []boardChange
		for _, c := range changes {
			if listed && (len(allow.kinds) == 0 || slices.Contains(allow.kinds, c.kind)) {
				continue
			}
			if !postsAccountFor(c.kind, codes) {
				unexplained = append(unexplained, c)
			}
		}
		if len(unexplained) == 0 {
			continue
		}
		t.Errorf("%s changed game %d's board without a post that accounts for it:\n%s\n"+
			"Posts it wrote: %s\n"+
			"Post it with an emitter (see log_coverage_test.go), or add it to silentBoardRoutes with the reason.",
			label, gameID, describeUnexplained(unexplained), describeCodes(codes))
	}
}

// describeUnexplained lists the unexplained changes, grouped by kind with the
// posts that would have accounted for each kind, so the failure says what to emit.
func describeUnexplained(changes []boardChange) string {
	const perKind = 3
	byKind := map[string][]boardChange{}
	var kinds []string
	for _, c := range changes {
		if _, seen := byKind[c.kind]; !seen {
			kinds = append(kinds, c.kind)
		}
		byKind[c.kind] = append(byKind[c.kind], c)
	}
	var b strings.Builder
	for _, k := range kinds {
		fmt.Fprintf(&b, "  %s change needs one of %s:\n", k, describePatterns(boardKindPosts[k]))
		for i, c := range byKind[k] {
			if i == perKind {
				fmt.Fprintf(&b, "    … and %d more\n", len(byKind[k])-perKind)
				break
			}
			fmt.Fprintf(&b, "    %s\n", c.text)
		}
	}
	return strings.TrimRight(b.String(), "\n")
}

func describePatterns(p []string) string {
	if len(p) == 0 {
		return "(no post is mapped for this kind: add it to boardKindPosts)"
	}
	return strings.Join(p, ", ")
}

func describeCodes(codes []string) string {
	if len(codes) == 0 {
		return "none"
	}
	return strings.Join(codes, ", ")
}

// recordingT collects what the guard reports instead of failing the test that
// is checking it.
type recordingT struct{ errs []string }

func (r *recordingT) Helper() {}
func (r *recordingT) Errorf(format string, args ...any) {
	r.errs = append(r.errs, fmt.Sprintf(format, args...))
}
func (r *recordingT) FailNow() { panic("recordingT.FailNow") }

// TestBoardGuardCatchesASilentChange proves the guard bites: a route that
// destroys an asset and writes nothing fails; the same route with a post that
// accounts for it passes; a post for something else does not account for it; and
// an allow-listed route is let through, but only for its listed kinds.
func TestBoardGuardCatchesASilentChange(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	peer := createBoardPeer(t, q, tg)

	serve := func(path string, h http.HandlerFunc) *recordingT {
		rt := &recordingT{}
		serveGuarded(rt, h, httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, path, nil))
		return rt
	}
	post := func(code string) {
		_, err := q.CreateSystemPost(t.Context(), dbgen.CreateSystemPostParams{
			GameID: tg.Game.ID, Body: "x", Severity: 1, SystemCode: &code,
		})
		assert.NoError(t, err)
	}

	silent := serve("/silent/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
	})
	require.Len(t, silent.errs, 1, "a destroyed asset with no post must fail the guard")
	require.Contains(t, silent.errs[0], "POST /silent/{id}")
	require.Contains(t, silent.errs[0], "destroyed=t", "the change must be named")
	require.Contains(t, silent.errs[0], "asset.destroyed", "the failure must say which post would do")

	peer = createBoardPeer(t, q, tg)
	posted := serve("/posted/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
		post("asset.destroyed")
	})
	require.Empty(t, posted.errs, "the same change with a log post must pass")

	for _, other := range []string{"plan.resolving", "plan.resolved.make", "plan.resolved", "plan.prepared", "plan.declared", "row.advanced", "phase.changed"} {
		peer = createBoardPeer(t, q, tg)
		wrong := serve("/wrong/1", func(http.ResponseWriter, *http.Request) {
			assert.NoError(t, q.DestroyAsset(t.Context(), peer))
			post(other)
		})
		require.Len(t, wrong.errs, 1, "%s must not account for a destroyed asset", other)
		require.Contains(t, wrong.errs[0], "Posts it wrote: "+other)
	}

	peer = createBoardPeer(t, q, tg)
	narrated := serve("/narrated/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
		post("plan.resolving")
		post("plan.make_war")
	})
	require.Empty(t, narrated.errs, "a plan's own narration accounts for what the plan did")

	peer = createBoardPeer(t, q, tg)
	marginaliaPost := serve("/marginalia/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
		post("marginalia.torn")
	})
	require.Len(t, marginaliaPost.errs, 1, "a marginalia post must not account for an asset change")

	peer = createBoardPeer(t, q, tg)
	silentBoardRoutes["POST /allowed/{id}"] = silentBoardRoute{reason: "test", kinds: []string{"marginalia"}}
	defer delete(silentBoardRoutes, "POST /allowed/{id}")
	wrongKind := serve("/allowed/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
	})
	require.Len(t, wrongKind.errs, 1, "an allow-list entry narrowed to marginalia must not excuse an asset change")
	silentBoardRoutes["POST /allowed/{id}"] = silentBoardRoute{reason: "test"}
	peer = createBoardPeer(t, q, tg)
	allowed := serve("/allowed/1", func(http.ResponseWriter, *http.Request) {
		assert.NoError(t, q.DestroyAsset(t.Context(), peer))
	})
	require.Empty(t, allowed.errs, "an allow-listed route may change the board silently")
}

// TestBoardKindPostsAreWellFormed keeps the map honest: every change kind the
// snapshot can emit has an entry, and no entry names a kind it never emits.
func TestBoardKindPostsAreWellFormed(t *testing.T) {
	for _, kind := range []string{
		"asset", "marginalia", "secret", "ranking", "law", "rumor",
		"shake_up_tokens", "plan_token", "banked_die", "shake_up_spend",
	} {
		require.NotEmpty(t, boardKindPosts[kind], "snapshot kind %q has no post mapped", kind)
	}
	for kind := range boardKindPosts {
		require.Contains(t, boardSnapshotSQL, "'"+kind+"'", "boardKindPosts names a kind the snapshot never emits")
	}
}

func createBoardPeer(t *testing.T, q *dbgen.Queries, tg testGame) int64 {
	t.Helper()
	a, err := q.CreateAsset(t.Context(), dbgen.CreateAssetParams{
		GameID: tg.Game.ID, OwnerID: tg.Players[0].ID, CreatorID: tg.Players[0].ID,
		AssetType: model.AssetPeer, Name: "Board guard peer",
	})
	require.NoError(t, err)
	return a.ID
}

// TestMain fails a full integration run in which the guard never ran, so a
// change that stops the harnesses reaching serveGuarded can't leave every test
// green while the guard does nothing. A filtered run (-run) or one with no
// database is exempt: it may legitimately touch no guarded route.
func TestMain(m *testing.M) {
	code := m.Run()
	strayMu.Lock()
	for _, site := range harnessStrays {
		fmt.Fprintln(os.Stderr, "outbox: a message was sent with no request behind it: "+site)
		code = 1
	}
	strayMu.Unlock()
	if code == 0 && harnessPool != nil && guardedRequests.Load() == 0 {
		if f := flag.Lookup("test.run"); f == nil || f.Value.String() == "" {
			fmt.Fprintln(os.Stderr, "board guard: a full integration run guarded no requests; "+
				"serveGuarded is no longer reached from the harnesses")
			code = 1
		}
	}
	os.Exit(code)
}
