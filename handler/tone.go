package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// tonesLocked reports whether tone edits are locked. Tones are
// reference material throughout lobby + prologue and lock once the
// main event begins.
func tonesLocked(phase model.GamePhase) bool {
	switch phase {
	case model.PhaseLobby, model.PhasePrologue:
		return false
	case model.PhaseMainEvent, model.PhaseShakeUp, model.PhaseEnded:
		return true
	}
	return true
}

// tonesUnlockedPhases inverts tonesLocked into the phase list
// LockToneTopic gates a tone write on. Derived rather than
// written out again so the lock rule keeps a single home, in tonesLocked.
func tonesUnlockedPhases() []string {
	all := model.AllGamePhases()
	out := make([]string, 0, len(all))
	for _, p := range all {
		if !tonesLocked(p) {
			out = append(out, string(p))
		}
	}
	return out
}

// ListToneTopics handles GET /api/tables/{id}/tone.
//
// What it returns is the viewer's own view of each topic and nothing more: the
// tile (the strictest setting anyone holds), their own setting, and their floor
// (the strictest among everyone else). No other player's setting beyond the
// floor ever leaves the server, and no player id does at all. See
// db/queries/tone_topics.sql, ListToneTopicViews.
func ListToneTopics(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, viewer, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		topics, err := s.Q.ListToneTopicViews(r.Context(), dbgen.ListToneTopicViewsParams{
			GameID:   gameID,
			PlayerID: viewer.ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not load topics", err)
			return
		}

		respond(w, http.StatusOK, map[string]any{"topics": topics})
	}
}

// The two ways a tone write can be turned away once the topic is locked. They
// leave the transaction as errors so it rolls back, and are told apart from a
// database failure by the code after it.
var (
	errToneForeignTopic = errors.New("topic belongs to another game")
	errTonesLocked      = errors.New("tones are locked")
)

// UpdateToneTopic handles PUT /api/tables/{id}/tone/{topicId}.
//
// The body is the caller's OWN setting for the topic. The tile is the strictest
// of everyone's, so a setting at or under someone else's can't lower it: the
// rule "only the player who raised a tone can lower it" holds by construction,
// and the server refuses no level for being low (a refusal would only add an
// error path the sheet has no room for: its only feedback is the wiggle).
// RULINGS, "Lobby and table setup".
func UpdateToneTopic(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		topicID, err := strconv.ParseInt(chi.URLParam(r, "topicId"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid topic id")
			return
		}

		var body struct {
			Status string `json:"status"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		status := model.ToneTopicStatus(body.Status)
		switch status {
		case model.ToneDefault, model.ToneInclude, model.ToneAvoidDetail, model.ToneNever:
			// valid
		default:
			respondErr(w, http.StatusBadRequest, "invalid status: must be default, include, avoid_detail, or never")
			return
		}

		var (
			locked  dbgen.LockToneTopicRow
			changed bool
			view    dbgen.RecomputeToneTileRow
		)
		// One write, one transaction, in this order. The lock comes first: it
		// makes two players' writes to one topic take turns, so neither misses
		// the other's row when it recomputes the tile. (FOR NO KEY UPDATE: see
		// LockToneTopic.)
		err = s.InTx(r.Context(), func(q *dbgen.Queries) error {
			var e error
			// 1. Lock the topic's row, with the phase gate.
			if locked, e = q.LockToneTopic(r.Context(), dbgen.LockToneTopicParams{
				ID:            topicID,
				AllowedPhases: tonesUnlockedPhases(),
			}); e != nil {
				return e
			}
			if locked.GameID != gameID {
				return errToneForeignTopic
			}
			if !locked.Unlocked {
				return errTonesLocked
			}
			// 2. Store the caller's own setting.
			if changed, e = q.SetToneSetting(r.Context(), dbgen.SetToneSettingParams{
				TopicID:  topicID,
				PlayerID: player.ID,
				Status:   string(status),
			}); e != nil {
				return e
			}
			// 3 and 4. Recompute the tile, storing it and drawing a new rev only
			// if it moved, and read the caller's view back.
			view, e = q.RecomputeToneTile(r.Context(), dbgen.RecomputeToneTileParams{
				TopicID:  topicID,
				PlayerID: player.ID,
			})
			return e
		})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			respondErr(w, http.StatusNotFound, "topic not found")
			return
		case errors.Is(err, errToneForeignTopic):
			respondErr(w, http.StatusForbidden, "topic does not belong to this game")
			return
		case errors.Is(err, errTonesLocked):
			respondErr(w, http.StatusConflict, "tones are locked once the main event begins")
			return
		case err != nil:
			respondInternalErr(w, r, "could not update topic", err)
			return
		}

		// Everyone's floor may have moved when this player's own setting did,
		// even if the tile did not (A holds Never, B goes from No opinion to
		// Include: the tile stays Never and A's floor becomes Include). So the
		// broadcast goes out on every write that changed the caller's own
		// setting, not only on a tile change, and each client then fetches its
		// own view. It stays anonymous: the topic, the tile and the rev, with no
		// player and no level but the tile's. A write that changed nothing sends
		// nothing. A tile that moved with no write behind it (an old server's
		// direct write, fixed by the recompute) is announced too.
		if changed || view.Rev != locked.Rev {
			if h, ok := manager.Get(gameID); ok {
				h.SendEvent(r.Context(), model.EventToneUpdated, model.ToneUpdatedPayload{
					TopicID: topicID,
					Topic:   locked.Topic,
					Status:  model.ToneTopicStatus(view.Status),
					Rev:     view.Rev,
				})
			}
		}

		// The writer's own view, so their client takes it from here and never
		// fetches for its own write. rev is the topic's revision after this
		// write, unchanged when the tile did not move (migration 068).
		respond(w, http.StatusOK, map[string]any{
			"topic_id":     topicID,
			"status":       view.Status,
			"own_status":   status,
			"floor_status": view.FloorStatus,
			"rev":          view.Rev,
		})
	}
}

// AddToneTopic handles POST /api/tables/{id}/tone.
func AddToneTopic(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}

		var body struct {
			Topic string `json:"topic"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		topicText, ok := textField(w, "topic", body.Topic, maxToneTopicLen)
		if !ok {
			return
		}
		body.Topic = topicText
		if body.Topic == "" {
			respondErr(w, http.StatusBadRequest, "topic is required")
			return
		}

		ctx := r.Context()
		game, err := s.Q.GetGameByID(ctx, gameID)
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "table not found")
			return
		}
		if tonesLocked(game.Phase) {
			respondErr(w, http.StatusConflict, "tones are locked once the main event begins")
			return
		}

		topic, err := s.Q.CreateToneTopic(ctx, dbgen.CreateToneTopicParams{
			GameID: gameID,
			Topic:  body.Topic,
			Status: model.ToneDefault,
		})
		if err != nil {
			respondInternalErr(w, r, "could not add topic", err)
			return
		}

		// Broadcast the new topic. It has no settings yet, so its floor and the
		// adder's own setting are No opinion.
		if h, ok := manager.Get(gameID); ok {
			h.SendEvent(ctx, model.EventToneUpdated, model.ToneUpdatedPayload{
				TopicID: topic.ID,
				Topic:   topic.Topic,
				Status:  topic.Status,
				Rev:     topic.Rev,
			})
		}

		respond(w, http.StatusCreated, map[string]any{"topic": dbgen.ListToneTopicViewsRow{
			ID:          topic.ID,
			GameID:      topic.GameID,
			Topic:       topic.Topic,
			Status:      topic.Status,
			Rev:         topic.Rev,
			OwnStatus:   string(model.ToneDefault),
			FloorStatus: string(model.ToneDefault),
		}})
	}
}
