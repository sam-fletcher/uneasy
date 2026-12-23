package handler

// handler/scene_waits.go — who a turn scene waits on (owner, 2026-12-22,
// DECISIONS "Who the scene waits on"), and the two buttons that say a player is
// finished. A plan's own scene waits on what its plan waits on, and none of this
// touches it.

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// The two answers, as stored in scene_answers.answer.
const (
	answerNothingToAdd = "nothing_to_add"
	answerSitOut       = "sit_out"
)

// sceneWaitees is the whole rule, from one row per player in seat order
// (ListSceneSeats). The game waits on, together:
//
//  1. every player with no character in the scene, while any character in it is
//     free, until they claim one or press "Sit this one out";
//  2. every player in the scene, except whoever last spoke in character and
//     anyone who has pressed "Nothing to add". An @-mention ends either
//     exception, until they next speak or press it;
//  3. if that leaves nobody, the scene's owner, even if they spoke last.
//
// The owner is always in the scene, and a scene nobody has spoken in counts its
// owner as the last speaker.
func sceneWaitees(ownerID int64, seats []dbgen.ListSceneSeatsRow) ([]int64, model.SceneTurn) {
	turn := model.SceneTurn{Cast: []int64{}, NothingToAdd: []int64{}, SittingOut: []int64{}, EveryoneDone: true}
	lastSpeaker, lastPost := ownerID, int64(0)
	for _, s := range seats {
		turn.CharacterFree = turn.CharacterFree || s.CharacterFree
		if s.SpokePostID > lastPost {
			lastSpeaker, lastPost = s.PlayerID, s.SpokePostID
		}
	}

	var acting []int64
	owesClaim := false
	for _, s := range seats {
		isOwner := s.PlayerID == ownerID
		switch {
		case isOwner || s.HasCharacter:
			if !isOwner {
				turn.Cast = append(turn.Cast, s.PlayerID)
				if s.Answer == answerNothingToAdd {
					turn.NothingToAdd = append(turn.NothingToAdd, s.PlayerID)
				} else {
					turn.EveryoneDone = false
				}
			}
			if s.Answer != answerNothingToAdd && (s.PlayerID != lastSpeaker || s.Called) {
				acting = append(acting, s.PlayerID)
			}
		case turn.CharacterFree:
			if s.Answer == answerSitOut {
				turn.SittingOut = append(turn.SittingOut, s.PlayerID)
			} else {
				turn.EveryoneDone, owesClaim = false, true
				acting = append(acting, s.PlayerID)
			}
		}
	}
	// Somebody sat out, and nobody without a character still owes an answer.
	turn.NobodyPlaying = len(turn.SittingOut) > 0 && !owesClaim
	// Never empty: an active scene is always somebody's move.
	if len(acting) == 0 {
		acting = []int64{ownerID}
	}
	return acting, turn
}

// sceneMarks is what the reminder check needs beyond the names: see
// pending_notifications' scene columns (migration 085).
func sceneMarks(sceneID, ownerID int64, seats []dbgen.ListSceneSeatsRow) *model.SceneMarks {
	m := &model.SceneMarks{SceneID: sceneID, Spoke: map[int64]int64{}, Opening: map[int64]bool{}}
	for _, s := range seats {
		m.Spoke[s.PlayerID] = s.SpokePostID
		// A wait first seen for a player who has neither spoken nor pressed in the
		// scene began with it; being mentioned is not acting. Never the owner's
		// (the ruling).
		m.Opening[s.PlayerID] = s.PlayerID != ownerID && s.SpokePostID == 0 && !s.Pressed
	}
	return m
}

// fillSceneWaits names who a scene_active row state waits on, when its scene is a
// turn scene. Both places that return scene_active (the turn scene and the
// follow-scene) come through here.
func fillSceneWaits(ctx context.Context, q *dbgen.Queries, rs *model.RowState, scenes []dbgen.Scene) error {
	if rs.Kind != model.RowStateSceneActive || rs.SceneID == nil {
		return nil
	}
	for _, sc := range scenes {
		if sc.ID != *rs.SceneID {
			continue
		}
		seats, err := q.ListSceneSeats(ctx, sc.ID)
		if err != nil {
			return err
		}
		acting, turn := sceneWaitees(sc.FocusPlayerID, seats)
		rs.ActingPlayerIDs, rs.SceneTurn = acting, &turn
		rs.SceneMarks = sceneMarks(sc.ID, sc.FocusPlayerID, seats)
	}
	return nil
}

// lockTurnScene takes the scene's row lock and returns the scene as it stands;
// live is false for a plan's scene or one that has ended.
func lockTurnScene(ctx context.Context, q *dbgen.Queries, sceneID int64) (scene dbgen.Scene, live bool, err error) {
	scene, err = q.LockScene(ctx, sceneID)
	if err != nil {
		return scene, false, err
	}
	return scene, scene.Kind == model.SceneKindTurn && !scene.EndedAt.Valid, nil
}

// answerScenePost is what a post or an edit does to the answers: speaking in
// character (speaker, 0 for table-talk and for an edit) clears the speaker's, and
// each newly armed mention calls its player back. moved reports that either
// happened.
func answerScenePost(
	ctx context.Context, q *dbgen.Queries, sceneID, speaker int64, mentioned []int64,
) (moved bool, err error) {
	if speaker != 0 {
		if err := q.DeleteSceneAnswer(ctx, dbgen.DeleteSceneAnswerParams{
			SceneID: sceneID, PlayerID: speaker,
		}); err != nil {
			return false, err
		}
	}
	if len(mentioned) > 0 {
		if err := q.CallSceneAnswers(ctx, dbgen.CallSceneAnswersParams{
			SceneID: sceneID, PlayerIds: mentioned,
		}); err != nil {
			return false, err
		}
	}
	return speaker != 0 || len(mentioned) > 0, nil
}

// sceneRefusal is why playerID may not press answer in this scene, or "".
func sceneRefusal(ownerID, playerID int64, answer string, seats []dbgen.ListSceneSeatsRow) string {
	if playerID == ownerID {
		return "The scene is yours: end it when you're satisfied."
	}
	free := false
	var mine dbgen.ListSceneSeatsRow
	for _, s := range seats {
		free = free || s.CharacterFree
		if s.PlayerID == playerID {
			mine = s
		}
	}
	switch {
	case answer == answerNothingToAdd && !mine.HasCharacter:
		return "You have no character in this scene."
	case answer == answerSitOut && mine.HasCharacter:
		return "You have a character in this scene."
	case answer == answerSitOut && !free:
		return "There is no free character left in this scene."
	}
	return ""
}

// AnswerScene handles POST /api/tables/{id}/scenes/{sid}/answer:
// {"answer": "nothing_to_add" | "sit_out", "on": bool}. It says on or off, never
// toggle, so a repeated request changes nothing.
//
// It posts nothing to the action log, as Ready on a roll and in the Prologue
// post nothing: it says only who the game is still waiting on.
func AnswerScene(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		sceneID, err := strconv.ParseInt(chi.URLParam(r, "sid"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid scene id")
			return
		}
		var body struct {
			Answer string `json:"answer"`
			On     bool   `json:"on"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Answer != answerNothingToAdd && body.Answer != answerSitOut {
			respondErr(w, http.StatusBadRequest, "invalid answer")
			return
		}

		ctx := r.Context()
		err = s.InTx(ctx, func(q *dbgen.Queries) error {
			scene, live, err := lockTurnScene(ctx, q, sceneID)
			switch {
			case isNoRows(err) || err == nil && scene.GameID != gameID:
				return httpErr(http.StatusNotFound, "scene not found")
			case err != nil:
				return err
			case !live:
				return httpErr(http.StatusConflict, "scene has ended")
			}
			seats, err := q.ListSceneSeats(ctx, scene.ID)
			if err != nil {
				return err
			}
			if msg := sceneRefusal(scene.FocusPlayerID, player.ID, body.Answer, seats); msg != "" {
				return httpErr(http.StatusConflict, msg)
			}
			var answer *string
			if body.On {
				answer = &body.Answer
			}
			return q.SetSceneAnswer(ctx, dbgen.SetSceneAnswerParams{
				SceneID: scene.ID, PlayerID: player.ID, Answer: answer,
			})
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, s.Q, manager, gameID)
		respond(w, http.StatusOK, map[string]any{"answer": body.Answer, "on": body.On})
	}
}
