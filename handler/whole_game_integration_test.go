//go:build integration

package handler

// Whole games, played the way players do, to find a game that gets stuck.
//
// Every other test sets one plan up on a fresh row, so a fault that needs what came
// before (#537: preparing Make War after a resolved plan froze the table) is invisible
// to them. This one plays from row 1 to the end of the Shake-Up. It asks the server who
// must act, tries moves for that player (whole_game_moves_integration_test.go) and lets
// the server refuse the ones that are not legal. It never judges legality itself.
//
// A game fails when nobody is named, a named player has every move refused, a move
// answers 5xx, the same state comes round too often, or the game runs past wgMaxMoves.
// It does not see what the page draws, races, leaks of hidden text, or an effect that is
// simply wrong: a game that runs on with wrong results passes.
//
// Too slow for every pull request, so it skips unless asked: each night on main
// (.github/workflows/whole-games-nightly.yml) and by hand. The seed fixes the players,
// the choices and every die, so a failing seed plays again:
//
//	make play-games                             # seeds 1 to 100, with a coverage table
//	make play-games SEEDS=200 SEEDS_FROM=5000   # 200 others
//	make play-games SEED=7                      # one seed; a failure prints every move
//
// A replay can differ if the server reads rows in no fixed order.

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/gametest"
	"uneasy/hub"
	"uneasy/model"
)

const (
	wgCoverageFrom = 20   // games enough that a plan none of them played out is no accident
	wgMaxMoves     = 2500 // accepted moves; a finished game takes a few hundred
	wgMaxSameState = 25   // times one state may come round before it counts as a loop
)

var wgPlanTypes = []model.PlanType{
	model.PlanMakeDemands, model.PlanProposeDecree, model.PlanExchangeCourtiers, model.PlanMakeWar,
	model.PlanMakeIntroductions, model.PlanSeekAnswers, model.PlanChronicleHistories,
	model.PlanClandestinelyLiaise, model.PlanSpreadPropaganda, model.PlanSpreadRumors,
	model.PlanProposeDuel, model.PlanHostFestivity,
}

// wgTally counts, over the games played, what happened to each plan.
type wgTally map[string]map[model.PlanType]int

func (c wgTally) count(column string, pt model.PlanType) {
	if c[column] == nil {
		c[column] = map[model.PlanType]int{}
	}
	c[column][pt]++
}

// wgFailure ends a game. signature groups the seeds that failed the same way.
type wgFailure struct{ signature, detail string }

type wgAsset struct {
	dbgen.Asset

	Marginalia []dbgen.Marginalium `json:"marginalia"`
}

// wholeGame is one game in play, and the last look at it.
type wholeGame struct {
	*planLifecycle

	rng     *rand.Rand
	tally   wgTally
	mine    map[model.PlanType]bool // plan types this game has prepared, to steer to the rest
	after   map[model.PlanType]bool // and those it has prepared on a turn after a resolved plan
	seen    map[uint64]int
	history []string
	ending  string

	game   dbgen.Game
	row    model.RowState
	plans  []dbgen.Plan
	assets []wgAsset
	shake  wgShake
}

// wgSeeds is the games asked for: WHOLE_GAME_SEED alone, or WHOLE_GAME_SEEDS of them
// counting up from WHOLE_GAME_SEEDS_FROM.
func wgSeeds() []int {
	env := func(name string) int {
		n, _ := strconv.Atoi(os.Getenv(name))
		return n
	}
	if one := env("WHOLE_GAME_SEED"); one > 0 {
		return []int{one}
	}
	from := max(env("WHOLE_GAME_SEEDS_FROM"), 1)
	var seeds []int
	for i := range env("WHOLE_GAME_SEEDS") {
		seeds = append(seeds, from+i)
	}
	return seeds
}

func TestWholeGames(t *testing.T) {
	seeds := wgSeeds()
	if len(seeds) == 0 {
		// Set but empty or unreadable must not pass the nightly run with no game played.
		if _, set := os.LookupEnv("WHOLE_GAME_SEEDS"); set {
			t.Fatal("WHOLE_GAME_SEEDS asks for no game")
		}
		t.Skip("whole games run on request: make play-games, or set WHOLE_GAME_SEEDS or WHOLE_GAME_SEED")
	}
	// openTestDB skips when the database is unreachable or won't migrate, and a skip
	// exits 0. Once games are asked for, playing none of them is a failure.
	t.Cleanup(func() {
		if t.Skipped() {
			t.Error("whole games were asked for and none was played")
		}
	})
	openTestDB(t)
	// Every move logs a line or two at Info, which would bury a failure.
	level := slog.SetLogLoggerLevel(slog.LevelWarn)
	t.Cleanup(func() { slog.SetLogLoggerLevel(level) })

	tally := wgTally{}
	stuck := map[string][]int{}
	var failed []int
	played := 0
	for _, seed := range seeds {
		passed := t.Run(fmt.Sprintf("seed=%d", seed), func(t *testing.T) {
			played++
			g := newWholeGame(t, seed, tally)
			if f := g.play(); f != nil {
				stuck[f.signature] = append(stuck[f.signature], seed)
				moves := g.history
				if len(seeds) > 1 {
					moves = moves[max(0, len(moves)-40):]
				}
				t.Errorf("seed %d: %s (replay: make play-games SEED=%d)\n%s\nmoves (%d in all):\n%s",
					seed, f.signature, seed, f.detail, len(g.history), strings.Join(moves, "\n"))
			}
		})
		if !passed {
			failed = append(failed, seed)
		}
	}

	t.Log(wgReport(tally, played))
	// Last, so it ends the log: every failed seed, the log guard's too.
	if len(failed) > 0 {
		t.Errorf("%d of %d games failed; replay one with make play-games SEED=n: %v\nstuck: %v",
			len(failed), played, failed, stuck)
		return
	}
	if played < wgCoverageFrom {
		return
	}
	// Every plan all the way through, and the two delay-reveal plans prepared where
	// #537 froze.
	for _, pt := range wgPlanTypes {
		assert.Positivef(t, tally["prepared"][pt], "no game prepared %s", pt)
		assert.Positivef(t, tally["resolved"][pt], "no game resolved %s", pt)
	}
	for _, pt := range []model.PlanType{model.PlanMakeWar, model.PlanClandestinelyLiaise} {
		assert.Positivef(t, tally["prepared after"][pt], "no game prepared %s after a plan", pt)
	}
}

// wgReport is one line a plan.
func wgReport(tally wgTally, played int) string {
	var report strings.Builder
	fmt.Fprintf(&report, "\n%d games", played)
	for _, pt := range wgPlanTypes {
		fmt.Fprintf(&report, "\n%-22s", pt)
		for _, column := range []string{"prepared", "prepared after", "resolved", "resolved after", "made", "marred"} {
			fmt.Fprintf(&report, "  %s %d", column, tally[column][pt])
		}
	}
	return report.String()
}

// newWholeGame seeds a main-event table at row 1. The seed picks the number of players,
// the ranking order, whether anyone wears the crown, and how the game is voted to end.
func newWholeGame(t *testing.T, seed int, tally wgTally) *wholeGame {
	t.Helper()
	ctx := context.Background()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	rng := rand.New(rand.NewPCG(uint64(seed), 1))

	dice := rand.New(rand.NewPCG(uint64(seed), 2))
	original := rollDie
	rollDie = func() int16 { return int16(dice.IntN(diceSides) + 1) }
	t.Cleanup(func() { rollDie = original })

	players := 2 + seed%4
	tg := newTestGame(t, q, players,
		gametest.WithStartingMarginalia(),
		gametest.WithRankings(model.CategoryPower, rng.Perm(players)),
		gametest.WithRankings(model.CategoryKnowledge, rng.Perm(players)),
		gametest.WithRankings(model.CategoryEsteem, rng.Perm(players)),
	)
	h := &planLifecycle{t: t, pool: pool, q: q, store: db.NewStore(pool), manager: hub.NewManager(), tg: tg}
	h.router = mountedDevRouter(h.store, h.manager)
	g := &wholeGame{
		planLifecycle: h, rng: rng, tally: tally,
		mine: map[model.PlanType]bool{}, after: map[model.PlanType]bool{}, seen: map[uint64]int{},
	}

	// A starting retinue is one asset of each type, the peer being the main character:
	// add an ordinary peer and a second of each other type, so there is something to
	// lose and still play on.
	for i, p := range tg.Players {
		token, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(ctx, dbgen.CreateSessionParams{Token: token, AccountID: p.AccountID})
		require.NoError(t, err)
		h.tokens = append(h.tokens, token)
		for _, kind := range []model.AssetType{
			model.AssetPeer, model.AssetHolding, model.AssetArtifact, model.AssetResource,
		} {
			a, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
				GameID: tg.Game.ID, OwnerID: p.ID, CreatorID: p.ID, AssetType: kind,
				Name: fmt.Sprintf("Spare %s %d", kind, i+1),
			})
			require.NoError(t, err)
			for position := range int16(2) {
				_, err = q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
					AssetID: a.ID, Position: position + 1, Text: "Seeded.",
				})
				require.NoError(t, err)
			}
		}
	}
	if seed%3 == 0 {
		rec := g.send(0, post("/api/dev/crown", obj{
			"game_id": tg.Game.ID, "player_id": tg.Players[rng.IntN(players)].ID,
		}))
		require.Equalf(t, http.StatusOK, rec.Code, "crown: %s", rec.Body)
	}

	g.ending = EndingModeSmoothLanding
	if seed%2 == 0 {
		g.ending = EndingModeExplosiveFinale
	}
	return g
}

// send is one request from the player in seat.
func (g *wholeGame) send(seat int, m wgMove) *httptest.ResponseRecorder {
	var body bytes.Buffer
	if m.body != nil {
		require.NoError(g.t, json.NewEncoder(&body).Encode(m.body))
	}
	requireMounted(g.t, g.router, m.method, m.path)
	req := httptest.NewRequest(m.method, m.path, &body)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: g.tokens[seat]})
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	g.router.ServeHTTP(rec, req)
	return rec
}

// play makes one move at a time, for one of the players the server is waiting on, until
// the game ends or cannot go on.
func (g *wholeGame) play() (failure *wgFailure) {
	defer func() {
		if r := recover(); r != nil {
			f, ok := r.(wgFailure)
			if !ok {
				panic(r)
			}
			failure = &f
		}
	}()
	for range wgMaxMoves {
		state := g.look()
		if g.game.Phase == model.PhaseEnded {
			return nil
		}
		if g.seen[state]++; g.seen[state] > wgMaxSameState {
			g.fail("going round", "the same state has come round too often")
		}
		waiting := g.waiting()
		if len(waiting) == 0 {
			g.fail("nobody is named", "")
		}
		g.move(waiting[g.rng.IntN(len(waiting))])
	}
	g.fail("too long", fmt.Sprintf("still going after %d moves", wgMaxMoves))
	return nil
}

func (g *wholeGame) fail(what, detail string) {
	var plan string
	if i := slices.IndexFunc(g.plans, func(p dbgen.Plan) bool {
		return g.row.PlanID != nil && p.ID == *g.row.PlanID
	}); i >= 0 {
		plan = " on " + string(g.plans[i].PlanType)
	}
	where := string(g.row.Kind)
	if g.game.Phase != model.PhaseMainEvent {
		where = string(g.game.Phase)
	}
	state, _ := json.Marshal(g.row)
	panic(wgFailure{
		signature: fmt.Sprintf("%s at %s%s", what, where, plan),
		detail: fmt.Sprintf("row %d, %d players, waiting on %v, row state %s\n%s",
			g.game.CurrentRow, len(g.tg.Players), g.names(g.waiting()), state, detail),
	})
}

func (g *wholeGame) names(ids []int64) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = fmt.Sprintf("P%d", g.seat(id)+1)
	}
	return out
}

func (g *wholeGame) seat(playerID int64) int {
	return slices.IndexFunc(g.tg.Players, func(p dbgen.Player) bool { return p.ID == playerID })
}

// read is a GET as the player in seat, decoded into out.
func (g *wholeGame) read(seat int, path string, out any) []byte {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: g.tokens[seat]})
	rec := httptest.NewRecorder()
	g.router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		panic(wgFailure{
			signature: fmt.Sprintf("GET answered %d", rec.Code),
			detail:    path + " " + rec.Body.String(),
		})
	}
	require.NoError(g.t, json.Unmarshal(rec.Body.Bytes(), out), path)
	return rec.Body.Bytes()
}

func (g *wholeGame) table(path string) string {
	return fmt.Sprintf("/api/tables/%d%s", g.tg.Game.ID, path)
}

// look reads the table as the page does, notes any plan that has resolved since the last
// look, and returns a print of the state for the loop check.
func (g *wholeGame) look() uint64 {
	var state struct {
		Game     dbgen.Game      `json:"game"`
		RowState *model.RowState `json:"row_state"`
	}
	g.read(0, g.table("/state"), &state)
	before := g.plans
	var plans struct {
		Plans []dbgen.Plan `json:"plans"`
	}
	var assets struct {
		Assets []wgAsset `json:"assets"`
	}
	planBytes := g.read(0, g.table("/plans"), &plans)
	assetBytes := g.read(0, g.table("/assets"), &assets)
	g.game, g.plans, g.assets = state.Game, plans.Plans, assets.Assets
	g.row = model.RowState{}
	if state.RowState != nil {
		g.row = *state.RowState
	}
	slices.SortFunc(g.assets, func(a, b wgAsset) int { return cmp.Compare(a.ID, b.ID) })
	slices.SortFunc(g.plans, func(a, b dbgen.Plan) int { return cmp.Compare(a.ID, b.ID) })
	g.noteResolved(before)

	sum := fnv.New64a()
	row, _ := json.Marshal(g.row)
	_, _ = fmt.Fprintf(sum, "%s %d %s %s %s", g.game.Phase, g.game.CurrentRow, row, planBytes, assetBytes)
	g.shake = wgShake{}
	if g.game.Phase == model.PhaseShakeUp {
		_, _ = sum.Write(g.read(0, g.table("/shake-up"), &g.shake))
	}
	if g.row.Kind == model.RowStateAwaitDiceRoll {
		var roll json.RawMessage
		_, _ = sum.Write(g.read(0, g.table("/rolls/active"), &roll))
	}
	return sum.Sum64()
}

// resolvedOnRow reports whether a plan other than except has already resolved on row.
func resolvedOnRow(plans []dbgen.Plan, row, except int64) bool {
	return slices.ContainsFunc(plans, func(p dbgen.Plan) bool {
		return p.ID != except && p.Status == model.PlanResolved &&
			p.RowNumber != nil && int64(*p.RowNumber) == row
	})
}

func (g *wholeGame) noteResolved(before []dbgen.Plan) {
	for _, p := range g.plans {
		was := slices.IndexFunc(before, func(b dbgen.Plan) bool { return b.ID == p.ID })
		// A plan closed with no result (a declined Spread Propaganda) was never played out.
		if p.Status != model.PlanResolved || p.Result == nil ||
			(was >= 0 && before[was].Status == model.PlanResolved) {
			continue
		}
		g.tally.count("resolved", p.PlanType)
		if p.RowNumber != nil && resolvedOnRow(before, int64(*p.RowNumber), p.ID) {
			g.tally.count("resolved after", p.PlanType)
		}
		g.tally.count(map[string]string{makeOutcome: "made", marOutcome: "marred"}[*p.Result], p.PlanType)
	}
}

// waiting is who the server says must act now.
func (g *wholeGame) waiting() []int64 {
	switch g.game.Phase {
	case model.PhaseMainEvent:
		return g.row.ActingPlayerIDs
	case model.PhaseShakeUp:
		return g.shake.waiting()
	default:
		return nil
	}
}

// move tries one player's candidate moves until the server takes one. The board guard (the
// same one every mutating request in these tests goes through) wraps the whole try,
// so a move that changes the board and says nothing fails the game; refused moves
// change nothing, and one pair of snapshots covers them all.
func (g *wholeGame) move(me int64) {
	candidates := g.candidates(me)
	var refused []string
	var taken *wgMove
	var response []byte
	guardBoard(g.t, "", func() string {
		for _, m := range candidates {
			body, _ := json.Marshal(m.body)
			line := fmt.Sprintf("P%d %s %s %s", g.seat(me)+1, m.method, m.path, body)
			rec := g.send(g.seat(me), m)
			answer := fmt.Sprintf("%s → %d %s", line, rec.Code, strings.TrimSpace(rec.Body.String()))
			switch {
			case rec.Code >= http.StatusInternalServerError:
				g.fail(fmt.Sprintf("a move answered %d", rec.Code), answer)
			case rec.Code < http.StatusMultipleChoices:
				g.history = append(g.history, fmt.Sprintf("row %d %s", g.game.CurrentRow, line))
				taken, response = &m, rec.Body.Bytes()
				return line
			}
			refused = append(refused, answer)
		}
		return ""
	})
	if taken == nil {
		g.fail("every move refused", fmt.Sprintf("P%d was offered:\n%s",
			g.seat(me)+1, strings.Join(refused, "\n")))
	}
	g.noteMove(*taken, response)
}

func (g *wholeGame) noteMove(m wgMove, response []byte) {
	if !strings.HasSuffix(m.path, "/prepare-plan") {
		return
	}
	var made struct {
		Plan dbgen.Plan `json:"plan"`
	}
	require.NoError(g.t, json.Unmarshal(response, &made))
	pt := made.Plan.PlanType
	g.mine[pt] = true
	g.tally.count("prepared", pt)
	if resolvedOnRow(g.plans, int64(g.game.CurrentRow), 0) {
		g.after[pt] = true
		g.tally.count("prepared after", pt)
	}
}
