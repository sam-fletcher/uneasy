package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

const maxPlayersPerGame = 5

// createMainCharacterPeer creates the empty main-character peer asset for a
// newly seated player. Per the Prologue rules, main characters exist before
// the Prologue loop; players fill in name and marginalia at any time.
func createMainCharacterPeer(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	player dbgen.Player,
) error {
	asset, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          gameID,
		OwnerID:         player.ID,
		CreatorID:       player.ID,
		AssetType:       model.AssetPeer,
		Name:            model.MainCharacterPlaceholder,
		IsMainCharacter: true,
	})
	if err != nil {
		return err
	}
	if h, ok := manager.Get(gameID); ok {
		h.SendEvent(ctx,
			model.EventAssetCreated,
			model.AssetPayload{Asset: assetWithMarginalia{Asset: asset, Marginalia: []dbgen.Marginalium{}}},
		)
	}
	return nil
}

// CreateTable handles POST /api/tables.
//
// Creates a new game table and seats the calling account as facilitator.
// Requires a logged-in session.
//
// A request with an Idempotency-Key makes one table however often it arrives
// (move_requests.go): a repeat answers 200 with the table the first copy made.
func CreateTable(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}

		key, ok := moveKey(w, r)
		if !ok {
			return
		}

		ctx := r.Context()

		code, err := db.GenerateJoinCode()
		if err != nil {
			respondInternalErr(w, r, "could not generate join code", err)
			return
		}

		var game dbgen.Game
		var player dbgen.Player
		seat := int16(1)
		status := http.StatusCreated
		err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
			gameID, repeat, cErr := claimAccountMove(ctx, tx.Q, acct.ID, key, moveKindTable)
			if cErr != nil {
				return cErr
			}
			if repeat {
				status = http.StatusOK
				var rErr error
				game, player, rErr = repeatedTable(ctx, tx.Q, acct.ID, gameID)
				return rErr
			}

			g, gErr := tx.Q.CreateGame(ctx, code)
			if gErr != nil {
				return fmt.Errorf("could not create table: %w", gErr)
			}
			game = g

			p, pErr := tx.Q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
				GameID:        game.ID,
				DisplayName:   acct.Username,
				AccountID:     acct.ID,
				IsFacilitator: true,
			})
			if pErr != nil {
				return fmt.Errorf("could not create player: %w", pErr)
			}
			player = p

			if sErr := tx.Q.SetPlayerSeatOrder(ctx, dbgen.SetPlayerSeatOrderParams{
				ID: player.ID, SeatOrder: &seat,
			}); sErr != nil {
				return fmt.Errorf("could not set seat order: %w", sErr)
			}
			player.SeatOrder = &seat

			if fErr := tx.Q.SetFacilitator(ctx, dbgen.SetFacilitatorParams{
				FacilitatorID: &player.ID,
				ID:            game.ID,
			}); fErr != nil {
				return fmt.Errorf("could not set facilitator: %w", fErr)
			}
			game.FacilitatorID = &player.ID

			if tErr := db.SeedDefaultToneTopics(ctx, tx.Q, game.ID); tErr != nil {
				return fmt.Errorf("could not seed tone topics: %w", tErr)
			}
			if mcErr := createMainCharacterPeer(ctx, tx.Q, tx.Manager, game.ID, player); mcErr != nil {
				return fmt.Errorf("could not create main character: %w", mcErr)
			}
			return recordAccountMove(ctx, tx.Q, acct.ID, key, game.ID)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		manager.GetOrCreate(game.ID)

		respond(w, status, map[string]any{
			"game":   game,
			"player": player,
		})
	}
}

// repeatedTable answers a create that already made its table: the game and the creator's seat
// as they stand now. A game can be deleted after its claim was made (the claim hangs off the
// account), and that is 410, on which the page lets its key go.
func repeatedTable(
	ctx context.Context, q *dbgen.Queries, accountID, gameID int64,
) (dbgen.Game, dbgen.Player, error) {
	game, err := q.GetGameByID(ctx, gameID)
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.Game{}, dbgen.Player{}, httpErr(http.StatusGone,
			"That table has since been deleted. Tap again to create a new one.")
	}
	if err != nil {
		return dbgen.Game{}, dbgen.Player{}, repeatedRow("table", err)
	}
	player, err := q.GetPlayerByAccountAndGame(ctx, dbgen.GetPlayerByAccountAndGameParams{
		AccountID: accountID, GameID: gameID,
	})
	if err != nil {
		return dbgen.Game{}, dbgen.Player{}, repeatedRow("seat at the table", err)
	}
	return game, player, nil
}

// JoinTable handles POST /api/tables/join.
//
// Adds the calling account to an existing table via join code. Idempotent
// if the account is already seated. Rejects if the table has left the lobby
// phase, or is at the hard-coded 5-player cap.
func JoinTable(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}

		var body struct {
			JoinCode string `json:"join_code"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		body.JoinCode = strings.ToUpper(strings.TrimSpace(body.JoinCode))
		if body.JoinCode == "" {
			respondErr(w, http.StatusBadRequest, "join_code is required")
			return
		}

		ctx := r.Context()

		game, err := s.Q.GetGameByJoinCode(ctx, body.JoinCode)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "join code not found")
			return
		}

		// Already seated → idempotent success.
		existing, err := s.Q.GetPlayerByAccountAndGame(ctx, dbgen.GetPlayerByAccountAndGameParams{
			AccountID: acct.ID,
			GameID:    game.ID,
		})
		if err == nil {
			respond(w, http.StatusOK, map[string]any{"game": game, "player": existing})
			return
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			respondInternalErr(w, r, "could not check membership", err)
			return
		}

		// The table is sealed once the facilitator starts the prologue: a game
		// past the lobby has rankings, prologue history and plan tokens that a
		// late arrival would have no share of (ADR LOBBY_AND_CHECKLIST R1).
		// This sits below the already-seated short-circuit so a seated player
		// re-joining their own running table still succeeds.
		if game.Phase != model.PhaseLobby {
			respondErr(w, http.StatusConflict, "this table has already started")
			return
		}

		// Capacity check (not race-free; acceptable for ~10 users).
		count, err := s.Q.CountPlayersInGame(ctx, game.ID)
		if err != nil {
			respondInternalErr(w, r, "could not check capacity", err)
			return
		}
		if count >= maxPlayersPerGame {
			respondErr(w, http.StatusConflict, "table is full")
			return
		}

		var player dbgen.Player
		seat := int16(count + 1)
		err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
			p, jErr := seatJoiner(ctx, tx, game, acct.ID, acct.Username, seat)
			player = p
			return jErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusCreated, map[string]any{
			"game":   game,
			"player": player,
		})
	}
}

// seatJoiner seats an account at the table in the join's transaction: the player,
// the seat order, the roster event, the main character, and the join's log line.
func seatJoiner(
	ctx context.Context, tx *PlanDeps, game dbgen.Game, accountID int64, username string, seat int16,
) (dbgen.Player, error) {
	player, err := tx.Q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID:        game.ID,
		DisplayName:   username,
		AccountID:     accountID,
		IsFacilitator: false,
	})
	if err != nil {
		return dbgen.Player{}, fmt.Errorf("could not join table: %w", err)
	}
	if sErr := tx.Q.SetPlayerSeatOrder(ctx, dbgen.SetPlayerSeatOrderParams{
		ID: player.ID, SeatOrder: &seat,
	}); sErr != nil {
		return player, fmt.Errorf("could not set seat order: %w", sErr)
	}
	player.SeatOrder = &seat

	// The roster first: the joiner's name must be on the table before the line that
	// names them. Sent through the held manager, so it goes out at commit, in order.
	if h, ok := tx.Manager.Get(game.ID); ok {
		h.SendEvent(ctx, model.EventPlayerJoined, model.PlayerJoinedPayload{Player: player})
	}

	if mcErr := createMainCharacterPeer(ctx, tx.Q, tx.Manager, game.ID, player); mcErr != nil {
		return player, fmt.Errorf("could not create main character: %w", mcErr)
	}
	return player, postJoinLine(ctx, tx, game, player)
}

// postJoinLine writes the join's log line. A join is a log line (owner, 2026-12-12):
// the table is archived once nobody has posted in 30 days (ListGamesWithActivity),
// so the line is what keeps an invited lobby off the archived list. It is written in
// the join's transaction, so a join that fails posts nothing, and a repeat join
// never gets here.
func postJoinLine(ctx context.Context, tx *PlanDeps, game dbgen.Game, player dbgen.Player) error {
	hadPosts, err := tx.Q.GamePostExistsAfter(ctx, dbgen.GamePostExistsAfterParams{GameID: game.ID, ID: 0})
	if err != nil {
		return fmt.Errorf("could not read the table's feed: %w", err)
	}
	post, posted := writeSystemPost(ctx, tx.Q, game.ID, "lobby.joined", model.SeverityDefault,
		playerDisplayName(ctx, tx.Q, player.ID)+" joined the table",
		logRow(game), nil, nil, map[string]any{"player_id": player.ID})
	if !posted {
		// writeSystemPost has warned about the insert. Here the join itself fails: a
		// failed insert has already aborted this transaction, so the seat goes too.
		// The route logs the failure once, from this error.
		return fmt.Errorf("join rolled back: its log line could not be written (game %d, player %d)",
			game.ID, player.ID)
	}
	// Written like any post: a joiner who was up to date (the table had no post before
	// theirs) leaves it with nothing unread. Anyone else keeps the marker where a new
	// seat starts, so earlier chat and the join line both show as new.
	if !hadPosts {
		if _, mErr := tx.Q.UpdateReadMarker(ctx, dbgen.UpdateReadMarkerParams{
			RequestedID: post.ID, GameID: game.ID, PlayerID: player.ID,
		}); mErr != nil {
			return fmt.Errorf("join rolled back: could not mark the join read (game %d, player %d): %w",
				game.ID, player.ID, mErr)
		}
	}
	broadcastSystemPost(ctx, tx.Manager, game.ID, post)
	return nil
}

// GetTable handles GET /api/tables/{id}.
func GetTable(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		ctx := r.Context()

		game, err := s.Q.GetGameByID(ctx, gameID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "table not found")
			return
		}

		players, err := s.Q.GetPlayersByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load members", err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"game":    game,
			"players": players,
		})
	}
}
