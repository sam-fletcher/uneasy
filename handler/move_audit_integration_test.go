//go:build integration

package handler

// move_audit_integration_test.go — which game phases each write route takes a move in,
// and that the server refuses it in every other phase and changes nothing.
//
// The principle (owner, 2026-12-24): the server takes a move only if an up-to-date screen
// would offer it, or if it repeats one that already landed. This is the phase half of
// that, held by a test and not by a general check on the live server: there a wrong entry
// could stick a game, here it only fails.
//
// Every write route of the deployed table is either in noGameRoutes, with why, or in
// auditedMoves (move_audit_moves_integration_test.go). A route added without a class
// fails TestMoveAudit_EveryRouteIsClassified. An audited move is one of three kinds:
//
//   - The server reads the phase (leans empty). The move is set up, sent in each phase it
//     is closed in with only games.phase changed, and then sent in each phase it is open
//     in, from the same setup, where it must succeed. The phase is all that differs.
//   - The server reads the state of the thing acted on (leans set): a plan resolving, a
//     roll unresolved. Changing the phase alone would invent states no game reaches, so
//     the move is sent with the thing ended, each way it can end (endsTwoWays), and must be
//     answered in that gate's own words. move_audit_exits_integration_test.go shows no
//     such thing outlives its phase.
//   - The same, gateOnly: the plan routes, the roll routes and a reveal. They have no
//     successful request here. With the thing still there, the same request from the same
//     seat must be answered with something else. That shows the gate is there, answers
//     ahead of the body, and lets the request through while the thing is there. It does
//     not show that the move works, or that this seat may make it: many of these requests
//     are stopped next by their missing body.
//
// Not covered: whose turn it is (a move from the wrong seat), the exact step within a
// phase, two moves at the same instant, a repeat of a move that already landed, the
// /api/dev routes, account routes, and chat. A route that does two things by its body
// needs an entry for each (`as`), and nothing here finds a third. Nor does anything here
// see a GET route that writes, or a route mounted only under a config flag the test server
// doesn't set, and the reasons in noGameRoutes are taken on trust. In the lobby and
// Prologue a war move is refused for want of a war, so those two phases show nothing about
// its phase check.

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// noGameRoutes are the write routes that change no game, each with why.
var noGameRoutes = map[string]string{
	"POST /api/accounts":                 "account: signs up",
	"PATCH /api/accounts/me":             "account: a new name follows the player into their games, finished ones too",
	"POST /api/sessions":                 "account: signs in",
	"DELETE /api/sessions":               "account: signs out",
	"POST /api/passkeys/signup/begin":    "account: passkey",
	"POST /api/passkeys/signup/finish":   "account: passkey",
	"POST /api/passkeys/login/begin":     "account: passkey",
	"POST /api/passkeys/login/finish":    "account: passkey",
	"POST /api/passkeys/register/begin":  "account: passkey",
	"POST /api/passkeys/register/finish": "account: passkey",
	"DELETE /api/passkeys/{id}":          "account: passkey",

	"POST /api/push-subscriptions":   "device: push notifications",
	"DELETE /api/push-subscriptions": "device: push notifications",

	"POST /api/feedback":        "to the owner: feedback",
	"POST /api/reset-requests":  "to the owner: a password reset request",
	"POST /api/password-resets": "account: redeems a password reset",
	"POST /api/render-crashes":  "to the owner: a crash report",

	"POST /api/tables": "makes a table: there is no game yet",

	"POST /api/tables/{id}/activity":                "the player's own marker: last active",
	"POST /api/tables/{id}/reminder-mute":           "the player's own setting: reminders",
	"PUT /api/tables/{id}/read-marker":              "the player's own marker: chat read",
	"POST /api/tables/{id}/read-marker/rewind":      "the player's own marker: chat read",
	"PUT /api/tables/{id}/seen/laws":                "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/rumors":              "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/rankings":            "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/tones":               "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/assets/{assetId}":    "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/retinues/{playerId}": "the player's own marker: seen",

	"POST /api/tables/{id}/posts":            "chat, open in every phase",
	"PATCH /api/tables/{id}/posts/{postID}":  "chat, open in every phase",
	"DELETE /api/tables/{id}/posts/{postID}": "chat, open in every phase",

	"POST /api/tables/{id}/prologue/place-set-asides": "retired: answers an old tab",
	"POST /api/tables/{id}/prologue/committed-hearts": "retired: answers an old tab",
	"POST /api/tables/{id}/prologue/done":             "retired: answers an old tab",
}

// leftover is something a game can be in the middle of: what a move's refusal rests on,
// and what the exits from a phase must leave none of.
type leftover string

const (
	leftResolvingPlan  leftover = "a resolving plan"
	leftPendingPlan    leftover = "a pending plan"
	leftOpenRoll       leftover = "an unresolved roll"
	leftOpenReveal     leftover = "an incomplete reveal"
	leftOpenScene      leftover = "an open turn scene"
	leftOpenVote       leftover = "an open ending vote"
	leftOpenSpend      leftover = "an open Shake-Up spend"
	leftWarCost        leftover = "an unpaid cost of battle"
	leftSurrenderClaim leftover = "an unclaimed surrender"
	leftNewcomer       leftover = "a newcomer due"
)

// leftoverCounts counts, for one game, each thing a gate can rest on.
var leftoverCounts = map[leftover]string{
	leftResolvingPlan: `SELECT count(*) FROM plans WHERE game_id = $1 AND status = 'resolving'`,
	leftPendingPlan:   `SELECT count(*) FROM plans WHERE game_id = $1 AND status = 'pending'`,
	leftOpenRoll:      `SELECT count(*) FROM dice_rolls WHERE game_id = $1 AND result IS NULL`,
	leftOpenReveal:    `SELECT count(*) FROM simultaneous_reveals WHERE game_id = $1 AND NOT is_complete`,
	leftOpenScene:     `SELECT count(*) FROM scenes WHERE game_id = $1 AND ended_at IS NULL`,
	leftOpenVote:      `SELECT count(*) FROM games WHERE id = $1 AND ending_vote_open`,
	leftOpenSpend: `SELECT count(*) FROM shake_up_spends
		WHERE game_id = $1 AND committed_at IS NULL AND abandoned_at IS NULL`,
	leftSurrenderClaim: `SELECT count(*) FROM war_surrender_claims c JOIN wars w ON w.id = c.war_id
		WHERE w.game_id = $1 AND c.fulfilled_at IS NULL`,
	leftNewcomer: `SELECT count(*) FROM late_arrivals WHERE game_id = $1 AND asset_id IS NULL`,
}

var (
	lobbyOnly       = []model.GamePhase{model.PhaseLobby}
	prologueOnly    = []model.GamePhase{model.PhasePrologue}
	mainOnly        = []model.GamePhase{model.PhaseMainEvent}
	shakeUpOnly     = []model.GamePhase{model.PhaseShakeUp}
	beforeTheEvent  = []model.GamePhase{model.PhaseLobby, model.PhasePrologue}
	mainAndShakeUp  = []model.GamePhase{model.PhaseMainEvent, model.PhaseShakeUp}
	untilTheShakeUp = []model.GamePhase{model.PhaseLobby, model.PhasePrologue, model.PhaseMainEvent}
	untilTheEnd     = []model.GamePhase{
		model.PhaseLobby, model.PhasePrologue, model.PhaseMainEvent, model.PhaseShakeUp,
	}
	// noPhase: the move is never open on this kind of thing (a Shake-Up roll has no vote).
	// The route's other entry holds the phase it is open in.
	noPhase = []model.GamePhase{}
)

// auditedMove is one write move and the phases the server takes it in.
type auditedMove struct {
	route string // "METHOD /path", as the router spells it
	as    string // names a second move on one route
	open  []model.GamePhase
	leans leftover // what refuses it, when that is not the phase itself
	says  string   // the gate's own words, required of every refusal that rests on it
	// phaseSays: a gateOnly route that reads the phase too, and what it says of it.
	phaseSays string
	gateOnly  bool
	setup     func(t *testing.T) auditTry
}

func (m auditedMove) name() string {
	if m.as == "" {
		return m.route
	}
	return m.route + " (" + m.as + ")"
}

// auditTry is one request, set up and ready to send.
type auditTry struct {
	h    *planLifecycle
	seat int
	path string
	body any
	ok   int // the answer of a request that lands; unused by a gateOnly move
	// really puts the game into what phase has beyond games.phase. For a move that leans
	// it ends the thing, whatever the phase, and runs once. For any other it takes away
	// the rows or wars a game in the lobby or Prologue never had, and does nothing in a
	// later phase: what it takes stays gone, so those two phases are sent last.
	really func(phase model.GamePhase)
	// takes counts, for the game ($1), what really takes away. A move that leans on
	// nothing and has a really must give it. It is counted before each later phase is
	// sent, and that it counts the right thing is taken on trust.
	takes string
	// orElse ends the thing the other way it can end: a plan cancelled rather than
	// resolved, a spend abandoned rather than committed (endsTwoWays).
	orElse func()
}

// endsTwoWays is each leftover a move leans on that a game can finish with in two ways. A
// gate that asks "is it resolved?" rather than "is it still resolving?" passes one and not
// the other.
var endsTwoWays = map[leftover]bool{
	leftResolvingPlan: true,
	leftPendingPlan:   true,
	leftOpenSpend:     true,
}

// moveGap is a move the server takes where this table says it should not. Each is known and
// waiting on its fix: once the server refuses it, the test fails until the entry is gone.
type moveGap struct {
	move    string // auditedMove.name()
	phase   model.GamePhase
	answers int
	why     string
}

func knownMoveGaps() []moveGap {
	const (
		noRows   = "no public record rows yet: the insert fails, so it answers 500 and changes nothing"
		intentNo = "a player who isn't in the roll is answered 200; no row changes, the table is sent an update"
	)
	return []moveGap{
		{"POST /api/tables/{id}/rows/{row}/summary", model.PhaseLobby, http.StatusInternalServerError, noRows},
		{"POST /api/tables/{id}/rows/{row}/summary", model.PhasePrologue, http.StatusInternalServerError, noRows},
		{"POST /api/rolls/{rollId}/intent (Shake-Up roll)", model.PhaseShakeUp, http.StatusOK, intentNo},
	}
}

func TestMoveAudit_EveryRouteIsClassified(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	served := map[string]bool{}
	routes, ok := h.router.(chi.Routes)
	require.True(t, ok, "the harness router can't be walked")
	require.NoError(t, chi.Walk(routes, func(
		method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler,
	) error {
		if method == http.MethodPost || method == http.MethodPut ||
			method == http.MethodPatch || method == http.MethodDelete {
			served[method+" "+route] = true
		}
		return nil
	}))
	moves := auditedMoves()
	require.NotEmpty(t, served, "no write routes found")
	require.NotEmpty(t, moves, "the audit is empty")
	require.NotEmpty(t, noGameRoutes)

	audited := map[string]bool{}
	everOpen := map[string]bool{}
	byName := map[string]auditedMove{}
	for _, m := range moves {
		_, dup := byName[m.name()]
		assert.Falsef(t, dup, "%s is listed twice", m.name())
		byName[m.name()] = m
		audited[m.route] = true
		everOpen[m.route] = everOpen[m.route] || len(m.open) > 0
		assert.Truef(t, served[m.route], "%s is audited but not served: a stale entry", m.route)
		assert.NotContainsf(t, noGameRoutes, m.route, "%s is in both lists", m.route)
		if m.leans != "" {
			assert.NotEmptyf(t, m.says, "%s leans on %s but not on any words of its gate", m.name(), m.leans)
		}
		if m.gateOnly {
			assert.NotEmptyf(t, m.leans, "%s has no successful request and names no gate", m.name())
		}
	}
	for route := range audited {
		assert.Truef(t, everOpen[route],
			"%s is open in no phase, so nothing shows a request to it is meaningful", route)
	}
	for route, why := range noGameRoutes {
		assert.Truef(t, served[route], "%s is in noGameRoutes but not served: a stale entry", route)
		assert.NotEmptyf(t, why, "%s gives no reason", route)
	}
	for route := range served {
		assert.Truef(t, audited[route] || noGameRoutes[route] != "",
			"%s is not classified: add it to auditedMoves (move_audit_moves_integration_test.go), "+
				"or to noGameRoutes if it changes no game (docs/development/testing.md)", route)
	}
	seen := map[string]bool{}
	for _, g := range knownMoveGaps() {
		key := g.move + " in " + string(g.phase)
		assert.Falsef(t, seen[key], "the gap %s is listed twice", key)
		seen[key] = true
		m, found := byName[g.move]
		assert.Truef(t, found, "the gap %s names no audited move", key)
		assert.NotContainsf(t, m.open, g.phase, "the gap %s is a phase the move is open in", key)
		assert.NotEmptyf(t, g.why, "the gap %s gives no reason", key)
	}
}

func TestMoveAudit_RefusedOutsideItsPhases(t *testing.T) {
	moves := auditedMoves()
	require.NotEmpty(t, moves, "the audit is empty")
	for _, m := range moves {
		t.Run(m.name(), func(t *testing.T) {
			gaps := map[model.GamePhase]moveGap{}
			for _, g := range knownMoveGaps() {
				if g.move == m.name() {
					gaps[g.phase] = g
				}
			}
			spare := checkRefusals(t, m, gaps)
			// Each send that should land has a board of its own, since landing uses it up.
			// The first may have the one the refusals left as they found it.
			for _, phase := range m.open {
				if spare == nil {
					fresh := m.setup(t)
					spare = &fresh
				}
				checkLands(t, m, *spare, phase)
				spare = nil
			}
			for _, g := range gaps {
				checkGapStillOpen(t, m, g)
			}
		})
	}
}

// checkRefusals sends the move wherever it must be refused, all from one setup: a refusal
// changes nothing, so the next phase starts from the same board. It returns that setup if
// nothing else touched it either, and nil if not.
func checkRefusals(t *testing.T, m auditedMove, gaps map[model.GamePhase]moveGap) *auditTry {
	t.Helper()
	a := m.setup(t)
	frames := captureFrames(t, a.h.manager, a.h.tg.Game.ID, a.h.tg.Players[0])
	var before map[string]string // the board as it stands; nil when it has to be read
	refused := func(phase model.GamePhase, says string) {
		t.Helper()
		setPhase(t, a.h, phase)
		if before == nil {
			before = auditSnapshot(t, a.h.pool)
		}
		mark := len(eventTypes(t, frames()))
		code, body := sendMove(t, m, a)
		assert.Truef(t, code >= 400 && code < 500,
			"%s: accepted in %s, outside its phases: %d %v", m.name(), phase, code, body)
		if says != "" {
			assert.Equalf(t, says, body["error"], "%s in %s: refused, but not by its gate", m.name(), phase)
		}
		after := auditSnapshot(t, a.h.pool)
		assert.Equalf(t, before, after, "%s in %s changed the game", m.name(), phase)
		assertPhase(t, a.h, m.name(), phase)
		before = after
		assert.Emptyf(t, eventTypes(t, frames())[mark:], "%s in %s announced something", m.name(), phase)
	}

	var withTheThingEnded []model.GamePhase
	for _, phase := range model.AllGamePhases() {
		_, gap := gaps[phase]
		switch {
		case gap:
		case m.phaseSays != "" && phase != model.PhaseMainEvent:
			// The route reads the phase too: that check is tried with the thing still there,
			// so it goes before anything ends it.
			refused(phase, m.phaseSays)
		case m.leans != "" || !slices.Contains(m.open, phase):
			withTheThingEnded = append(withTheThingEnded, phase)
		}
	}
	// Lobby and Prologue last: a move sent after their rows or wars are gone would be
	// refused for want of them, whether or not the server reads the phase.
	early := func(p model.GamePhase) int {
		if slices.Contains(beforeTheEvent, p) {
			return 1
		}
		return 0
	}
	slices.SortStableFunc(withTheThingEnded, func(a, b model.GamePhase) int { return early(a) - early(b) })
	touched := false
	for _, phase := range withTheThingEnded {
		// What really takes away stays gone, and a later phase would then be refused for want
		// of it, whatever the server reads. The order above keeps that from happening, and
		// this looks for itself rather than trust it.
		if a.really != nil && m.leans == "" {
			require.NotEmptyf(t, a.takes, "%s: say in takes what really takes away", m.name())
			if !slices.Contains(beforeTheEvent, phase) {
				var left int
				require.NoError(t, a.h.pool.QueryRow(context.Background(), a.takes, a.h.tg.Game.ID).Scan(&left))
				require.NotZerof(t, left, "%s: %s is tried with what the move needs already taken away",
					m.name(), phase)
			}
		}
		if a.really != nil && (m.leans == "" || !touched) {
			if m.leans != "" {
				require.NotZerof(
					t,
					standing(t, a.h, m.leans),
					"%s leans on %s, and its setup has none",
					m.name(),
					m.leans,
				)
			}
			a.really(phase)
			touched, before = true, nil
			if m.leans != "" {
				assert.Zerof(t, standing(t, a.h, m.leans), "%s: ending it left %s", m.name(), m.leans)
			}
		}
		refused(phase, m.says)
	}
	// Only the thing's state can refuse it in a phase it is open in, so the other ending is
	// tried there.
	if endsTwoWays[m.leans] {
		require.NotNilf(t, a.orElse, "%s: %s can end two ways, and only one is set up", m.name(), m.leans)
		a.orElse()
		touched, before = true, nil
		assert.Zerof(t, standing(t, a.h, m.leans), "%s: ending it the other way left %s", m.name(), m.leans)
		for _, phase := range m.open {
			refused(phase, m.says)
		}
	}
	if touched {
		return nil
	}
	return &a
}

// checkLands is the control: the same request, from the same setup, in a phase it is open
// in. A gateOnly move need only get past its gate.
func checkLands(t *testing.T, m auditedMove, a auditTry, phase model.GamePhase) {
	t.Helper()
	setPhase(t, a.h, phase)
	code, body := sendMove(t, m, a)
	if !m.gateOnly {
		assert.Equalf(t, a.ok, code, "%s: the control did not succeed in %s: %v", m.name(), phase, body)
		return
	}
	assert.NotContainsf(t, []string{m.says, m.phaseSays}, errorOf(body),
		"%s in %s: the gate refuses it with the thing still there", m.name(), phase)
	assert.NotContainsf(t, []int{http.StatusForbidden, http.StatusNotFound, http.StatusInternalServerError}, code,
		"%s in %s: the control has to show the gate letting it through, and this answer doesn't: %v",
		m.name(), phase, body)
}

// errorOf is the message of a refusal, or "answered" for a request that was not refused, so
// that an empty says never matches it.
func errorOf(body map[string]any) string {
	if msg, ok := body["error"].(string); ok {
		return msg
	}
	return "answered"
}

func checkGapStillOpen(t *testing.T, m auditedMove, g moveGap) {
	t.Helper()
	a := m.setup(t)
	setPhase(t, a.h, g.phase)
	// For a move that leans, really ends the thing: the gap is the server taking it on one.
	if a.really != nil && m.leans == "" {
		a.really(g.phase)
	}
	before := auditSnapshot(t, a.h.pool)
	code, body := sendMove(t, m, a)
	assert.Equalf(t, g.answers, code,
		"%s in %s no longer answers %d: if the server refuses it now, take its entry out of knownMoveGaps: %v",
		g.move, g.phase, g.answers, body)
	if g.answers >= http.StatusBadRequest {
		assert.Equalf(t, before, auditSnapshot(t, a.h.pool), "%s in %s changed the game", g.move, g.phase)
		assertPhase(t, a.h, g.move, g.phase)
	}
}

// standing is how many of a leftover the game has.
func standing(t *testing.T, h *planLifecycle, kind leftover) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(context.Background(), leftoverCounts[kind], h.tg.Game.ID).Scan(&n))
	return n
}

// assertPhase holds the one column auditSnapshot leaves out: still what setPhase made it.
func assertPhase(t *testing.T, h *planLifecycle, move string, phase model.GamePhase) {
	t.Helper()
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	assert.Equalf(t, phase, game.Phase, "%s in %s changed the phase", move, phase)
}

func setPhase(t *testing.T, h *planLifecycle, phase model.GamePhase) {
	t.Helper()
	require.NoError(t, h.q.SetGamePhase(context.Background(), dbgen.SetGamePhaseParams{
		ID: h.tg.Game.ID, Phase: phase,
	}))
}

func sendMove(t *testing.T, m auditedMove, a auditTry) (int, map[string]any) {
	t.Helper()
	method, _, _ := strings.Cut(m.route, " ")
	requireMounted(t, a.h.router, method, a.path)
	var rdr io.Reader
	if a.body != nil {
		buf, err := json.Marshal(a.body)
		require.NoError(t, err)
		rdr = bytes.NewReader(buf)
	}
	req := httptest.NewRequest(method, a.path, rdr)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: a.h.tokens[a.seat]})
	if a.body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	// Not serveGuarded: whether a landed move wrote its log line is for each route's own
	// tests, and a join adds its assets under a line that check doesn't count. What must
	// not change here is compared table by table.
	a.h.router.ServeHTTP(rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

// auditSnapshot is every row of every table, as text, so two can be compared and the
// difference names its table. Left out: the two activity stamps a refused request may
// write, the session's (sessions) and the player's (players.last_active_at); and
// games.phase, which the audit sets itself, so that one snapshot serves as the "after" of
// one send and the "before" of the next (assertPhase holds it).
func auditSnapshot(t *testing.T, pool *pgxpool.Pool) map[string]string {
	t.Helper()
	ctx := context.Background()
	rows, err := pool.Query(ctx, `
		SELECT table_name FROM information_schema.tables
		WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
		  AND table_name NOT IN ('schema_migrations', 'sessions')
		ORDER BY table_name`)
	require.NoError(t, err)
	var parts []string
	for rows.Next() {
		var table string
		require.NoError(t, rows.Scan(&table))
		leftOut := `- 'last_active_at'`
		if table == "games" {
			leftOut += ` - 'phase'`
		}
		parts = append(parts, `SELECT '`+table+`', coalesce(string_agg(r, E'\n' ORDER BY r), '')
			FROM (SELECT (to_jsonb(x) `+leftOut+`)::text AS r FROM "`+table+`" x) s`)
	}
	require.NoError(t, rows.Err())
	require.NotEmpty(t, parts, "no tables to compare")
	rows, err = pool.Query(ctx, strings.Join(parts, " UNION ALL "))
	require.NoError(t, err)
	out := map[string]string{}
	for rows.Next() {
		var table, content string
		require.NoError(t, rows.Scan(&table, &content))
		out[table] = content
	}
	require.NoError(t, rows.Err())
	require.Len(t, out, len(parts))
	return out
}
