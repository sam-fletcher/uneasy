package handler

// handler/dev_prologue.go — the dev seeds for the middle of the Prologue
// (POST /api/dev/seed, phase "prologue_choosing" and "prologue_ranking").
//
// Every other seed builds its state by writing rows (gametest). These two do
// not: they seat the table the way CreateTable and JoinTable do, start the
// Prologue, then make the claims by running ChoosePrologue itself, the handler
// the claim route is. Writing the rows by hand would pin today's schema and
// today's rules into the seed; running the route means a later rule change
// flows through the seed, and a seed can never describe a state the game
// cannot reach. Only the lobby is mirrored by hand (devSeedPrologueTable),
// which is what gametest does for every phase.
//
// The claims are a fixed pick list (devProloguePicks), so the same request
// always lands on the same board.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// The seed phases this file owns.
const (
	devPhasePrologueChoosing = "prologue_choosing"
	devPhasePrologueRanking  = "prologue_ranking"
)

// devPick is one tile of the pick list.
type devPick struct{ sheet, tile string }

// devProloguePicks is who claims which tile: devProloguePicks[round-1][seat].
// Whoever is first owed in the round claims next, so the seats claim in order
// and the list is read by seat. Fifteen distinct tiles, enough for five seats
// and three rounds; a smaller table uses the first columns.
//
// What it is built to leave on the board, at any table size from two to five:
//   - round 1: seat 2's Hailing From tile shares a card with seat 1's title, which was
//     made this round, so that slot is ANY, with no asset. Every table therefore has a
//     player holding ANY by the end of the choosing, so the ranking step is open
//     rather than settled by itself.
//   - round 2: the claims take cards that round 1 made (a take comes only from an
//     earlier round), and the last seat repeats a card it holds (ANY again).
//   - all three sheets are used: titles, Hailing From, and Laws & Rumors.
//
// A pick that stops being claimable (a tile renamed, a rule that refuses it) fails the
// seed with the route's own message, and the integration test for each phase says so.
var devProloguePicks = [3][5]devPick{
	{
		{gamepkg.PrologueSheetTitles, gamepkg.TitleMonarch},
		{gamepkg.PrologueSheetHailingFrom, "capital"},
		{gamepkg.PrologueSheetTitles, gamepkg.TitleParamour},
		{gamepkg.PrologueSheetHailingFrom, "seaside"},
		{gamepkg.PrologueSheetHailingFrom, "plains"},
	},
	{
		{gamepkg.PrologueSheetTitles, gamepkg.TitleConsort},
		{gamepkg.PrologueSheetLawsRumors, "popular_law"},
		{gamepkg.PrologueSheetLawsRumors, "selfish_law"},
		{gamepkg.PrologueSheetHailingFrom, "woods"},
		{gamepkg.PrologueSheetLawsRumors, "righteous_law"},
	},
	{
		{gamepkg.PrologueSheetHailingFrom, "desert"},
		{gamepkg.PrologueSheetHailingFrom, "mountains"},
		{gamepkg.PrologueSheetLawsRumors, "true_rumor"},
		{gamepkg.PrologueSheetHailingFrom, "river_delta"},
		{gamepkg.PrologueSheetHailingFrom, "frozen_lands"},
	},
}

// devSeedPrologue seeds a game mid-Prologue. phase is prologue_choosing or
// prologue_ranking; round and claims apply to the first only (DevSeed refuses
// them on the second).
//
//	prologue_choosing: round (1–3) is the open round and claims (0 to players-1)
//	  is how many players have claimed in it, so the game is mid-round. The
//	  rounds before it are complete.
//	prologue_ranking: every claim made, ranking step open.
func devSeedPrologue(
	ctx context.Context, s *db.Store, phase string, usernames []string, round, claims int,
) (gametest.SeededGame, error) {
	n := len(usernames)
	if n < 2 || n > maxPlayersPerGame {
		return gametest.SeededGame{}, fmt.Errorf("need 2..%d usernames, got %d", maxPlayersPerGame, n)
	}
	total := prologueRounds * n // prologue_ranking: every claim
	if phase == devPhasePrologueChoosing {
		if round < 1 || round > prologueRounds {
			return gametest.SeededGame{}, fmt.Errorf("round %d out of range 1..%d", round, prologueRounds)
		}
		if claims < 0 || claims >= n {
			return gametest.SeededGame{}, fmt.Errorf(
				"claims %d out of range 0..%d (claims made in the open round)",
				claims,
				n-1,
			)
		}
		total = (round-1)*n + claims
	}

	seeded, tokens, err := devSeedPrologueTable(ctx, s, usernames)
	if err != nil {
		return gametest.SeededGame{}, err
	}
	// Sessions exist only to let the claim route see who is claiming; the seed's callers
	// log in through /api/dev/login, as they do for every other seed.
	defer func() {
		for _, tok := range tokens {
			_ = s.Q.DeleteSession(ctx, tok)
		}
	}()

	if err = devClaim(ctx, s, seeded, tokens, total); err != nil {
		_, _ = s.Q.DeleteGame(ctx, seeded.Game.ID) // not a half-built game left behind
		return gametest.SeededGame{}, err
	}

	g, err := s.Q.GetGameByID(ctx, seeded.Game.ID)
	if err != nil {
		return gametest.SeededGame{}, fmt.Errorf("reload game: %w", err)
	}
	if phase == devPhasePrologueRanking {
		// The picks leave ANY to place, so a declare step is open. Closing, or none,
		// means a rule change settled the ranking by itself.
		if g.PrologueRankingStep == nil || *g.PrologueRankingStep == gamepkg.PrologueStepClosing {
			_, _ = s.Q.DeleteGame(ctx, seeded.Game.ID)
			return gametest.SeededGame{}, fmt.Errorf(
				"the pick list no longer leaves the ranking step open (step %v): nobody holds ANY to place",
				g.PrologueRankingStep)
		}
	}
	seeded.Game = g
	return seeded, nil
}

// devSeedPrologueTable seats the players in the lobby and starts the Prologue,
// mirroring CreateTable, JoinTable and StartPrologue (the first seat is the
// facilitator; each has the empty main-character peer; tone topics are seeded).
// It returns one session token per player, in seat order. On an error it
// deletes the game it began.
func devSeedPrologueTable(
	ctx context.Context, s *db.Store, usernames []string,
) (gametest.SeededGame, []string, error) {
	q := s.Q
	code, err := db.GenerateJoinCode()
	if err != nil {
		return gametest.SeededGame{}, nil, fmt.Errorf("generate join code: %w", err)
	}
	g, err := q.CreateGame(ctx, code)
	if err != nil {
		return gametest.SeededGame{}, nil, fmt.Errorf("create game: %w", err)
	}
	fail := func(msg string, err error) (gametest.SeededGame, []string, error) {
		_, _ = q.DeleteGame(ctx, g.ID)
		return gametest.SeededGame{}, nil, fmt.Errorf("%s: %w", msg, err)
	}

	// No hub: nobody is connected to a game that did not exist a moment ago, so a broadcast
	// has nowhere to go (Manager.Get finds none). CreateTable's own call to GetOrCreate would
	// start a hub goroutine that nothing stops.
	noHub := hub.NewManager()
	players := make([]dbgen.Player, len(usernames))
	tokens := make([]string, len(usernames))
	for i, username := range usernames {
		acct, aErr := gametest.FindOrCreateAccount(ctx, q, username)
		if aErr != nil {
			return fail(fmt.Sprintf("account %q", username), aErr)
		}
		p, pErr := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
			GameID: g.ID, DisplayName: username, AccountID: acct.ID, IsFacilitator: i == 0,
		})
		if pErr != nil {
			return fail(fmt.Sprintf("create player %q", username), pErr)
		}
		seat := int16(i + 1)
		if sErr := q.SetPlayerSeatOrder(ctx, dbgen.SetPlayerSeatOrderParams{ID: p.ID, SeatOrder: &seat}); sErr != nil {
			return fail("set seat order", sErr)
		}
		p.SeatOrder = &seat
		if mErr := createMainCharacterPeer(ctx, q, noHub, g.ID, p); mErr != nil {
			return fail("create main character", mErr)
		}
		tok, tErr := db.NewCookieToken()
		if tErr != nil {
			return fail("session token", tErr)
		}
		if _, cErr := q.CreateSession(ctx, dbgen.CreateSessionParams{Token: tok, AccountID: acct.ID}); cErr != nil {
			return fail("open session", cErr)
		}
		players[i], tokens[i] = p, tok
	}
	if fErr := q.SetFacilitator(ctx, dbgen.SetFacilitatorParams{FacilitatorID: &players[0].ID, ID: g.ID}); fErr != nil {
		return fail("set facilitator", fErr)
	}
	if tErr := db.SeedDefaultToneTopics(ctx, q, g.ID); tErr != nil {
		return fail("seed tone topics", tErr)
	}
	if pErr := q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: g.ID, Phase: model.PhasePrologue}); pErr != nil {
		return fail("set phase", pErr)
	}
	g, err = q.GetGameByID(ctx, g.ID)
	if err != nil {
		return fail("reload game", err)
	}
	return gametest.SeededGame{Game: g, Players: players}, tokens, nil
}

// devClaim makes `total` claims through ChoosePrologue, each by the player the
// round says is first owed, taking the tile the pick list gives their seat.
func devClaim(
	ctx context.Context, s *db.Store, seeded gametest.SeededGame, tokens []string, total int,
) error {
	router := chi.NewRouter()
	router.Use(appMiddleware.EnsureSession(s.Q))
	router.Post("/tables/{id}/prologue/choose", ChoosePrologue(s, hub.NewManager()))
	path := fmt.Sprintf("/tables/%d/prologue/choose", seeded.Game.ID)

	for k := range total {
		turns, err := loadPrologueTurns(ctx, s.Q, seeded.Game.ID)
		if err != nil {
			return fmt.Errorf("claim %d: read the round: %w", k+1, err)
		}
		next := turns.firstClaimant()
		if next == nil {
			return fmt.Errorf("claim %d: the choosing is already over", k+1)
		}
		seat := -1
		for i := range seeded.Players {
			if seeded.Players[i].ID == *next {
				seat = i
			}
		}
		if seat < 0 {
			return fmt.Errorf("claim %d: player %d is not at the table", k+1, *next)
		}
		pick := devProloguePicks[turns.round-1][seat]
		tile := gamepkg.FindPrologueChoiceByID(pick.sheet, pick.tile)
		if tile == nil {
			return fmt.Errorf("claim %d: no tile %s/%s", k+1, pick.sheet, pick.tile)
		}
		raw, err := json.Marshal(
			devClaimBody(ctx, s.Q, seeded.Game.ID, seeded.Players[seat], turns.round, pick.sheet, tile),
		)
		if err != nil {
			return fmt.Errorf("claim %d: %w", k+1, err)
		}
		// A request of its own, on no context of the caller's: the dev route is mounted inside
		// the app's router, and a request that carried its route context into this one would be
		// matched against the outer router's remaining path and find no route.
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, path, bytes.NewReader(raw))
		tok := tokens[seat]
		req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: tok}) //nolint:gosec // G124: in-process
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			return fmt.Errorf("claim %d (%s claims %s/%s): %d %s",
				k+1, seeded.Players[seat].DisplayName, pick.sheet, pick.tile, rec.Code, rec.Body.String())
		}
	}
	return nil
}

// devClaimBody is the claim a player's client would send for the tile now: what the
// picker shows for each card (make, take or ANY, read from the cards held and the open
// round with the rule the server applies), and a text for everything it could ask for.
// The server reads each text only where it applies (a name for a make, a note for a take,
// a title's marginalia on the titles sheet, a law's text on Laws & Rumors).
func devClaimBody(
	ctx context.Context, q *dbgen.Queries, gameID int64, claimant dbgen.Player, round int,
	sheet string, tile *gamepkg.PrologueChoice,
) map[string]any {
	cardAssets := make([]map[string]string, 0, len(tile.Cards))
	takeNotes := make([]map[string]string, 0, len(tile.Cards))
	expected := make([]map[string]string, 0, len(tile.Cards))
	peerTracks := make([]map[string]string, 0, len(tile.Cards))
	peerNotes := make([]map[string]string, 0, len(tile.Cards))
	for _, c := range tile.Cards {
		suit, label := string(c.Suit), string(c.Suit)+c.Value
		var held *gamepkg.HeldCard
		row, err := q.GetPlayerCard(ctx, dbgen.GetPlayerCardParams{GameID: gameID, CardSuit: suit, CardValue: c.Value})
		if err == nil {
			held = &gamepkg.HeldCard{HolderID: row.PlayerID}
			if row.MovedRound != nil {
				held.MovedRound = int(*row.MovedRound)
			}
		}
		outcome := gamepkg.ClaimSlotOutcome(held, claimant.ID, round)
		cardAssets = append(cardAssets, map[string]string{"suit": suit, "value": c.Value, "text": "Seeded " + label})
		takeNotes = append(takeNotes, map[string]string{"suit": suit, "value": c.Value, "text": "Taken for " + label})
		peerTracks = append(
			peerTracks,
			map[string]string{"suit": suit, "value": c.Value, "track": gamepkg.PrologueTrackPower},
		)
		peerNotes = append(peerNotes, map[string]string{"suit": suit, "value": c.Value, "text": "Serves " + label})
		expected = append(expected, map[string]string{"suit": suit, "value": c.Value, "outcome": string(outcome)})
	}
	return map[string]any{
		"sheet_type":        sheet,
		"tile_id":           tile.ID,
		"asset_text":        tile.Name + " (seeded)",
		"asset_marginalia":  []string{"Seeded by the dev shortcut"},
		"marginalia_text":   "Wears the title heavily",
		"law_or_rumor_text": "Seeded: no one sits before the crown does.",
		"card_assets":       cardAssets,
		"take_notes":        takeNotes,
		"expected_outcomes": expected,
		// A seeded peer serves on Power, with a marginalia for the make; the server reads each only
		// for a heart that makes or takes.
		"peer_tracks": peerTracks,
		"peer_notes":  peerNotes,
	}
}

// devSeedPrologueRequest reads a prologue seed's own fields, with their defaults
// (round 1, one claim made), and refuses what the seed has no use for rather than
// quietly ignoring it: a "rankings" order or a "laws" list sent to a game whose
// claims write those would be a request that did not do what it said.
func devSeedPrologueRequest(body *devSeedRequest) (round, claims int, err error) {
	switch {
	case body.CurrentRow != nil, len(body.Rankings) > 0, len(body.Plans) > 0,
		body.ShakeUpTokens != nil, body.ShakeUpStep != nil,
		body.Laws != nil, body.Rumors != nil, body.StartingMarginalia != nil:
		return 0, 0, fmt.Errorf(
			"%s takes only phase and players (and round and claims for prologue_choosing)",
			body.Phase,
		)
	case body.Phase == devPhasePrologueRanking && (body.Round != nil || body.Claims != nil):
		return 0, 0, fmt.Errorf("%s makes every claim: round and claims are for prologue_choosing", body.Phase)
	}
	round, claims = 1, 1
	if body.Round != nil {
		round = *body.Round
	}
	if body.Claims != nil {
		claims = *body.Claims
	}
	return round, claims, nil
}
