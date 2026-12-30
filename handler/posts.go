package handler

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// Windowed feed tuning (Chat Overhaul Phase 1b). See
// adr/CHAT_OVERHAUL_PLAN.md for the initial-window algorithm this backs.
const (
	initialWindowBase    = 100
	initialWindowContext = 30
	initialWindowCap     = 500
	defaultPageLimit     = 50
	maxPageLimit         = 200
	// catchUpCap bounds the ?after= reconnect catch-up. Without it the
	// response grows with everything posted since the client's newest post
	// — for a tab reconnecting after weeks away, that's the entire
	// intervening history in one allocation (measured: 42% of all server
	// allocations under load). When the cap truncates, has_more_after=true
	// tells the client to re-window instead of merging (chatFeed.ts
	// reconnectResync). Every query that lists posts takes a LIMIT
	// (db/post_lists_limit_test.go).
	catchUpCap = 500
	// editedOverlapSeconds is how far before the client's last server_time the
	// edited-since query looks. An edit's edited_at is its transaction's start, so
	// one that began just before a list was read but committed after it carries a
	// time earlier than that list's server_time; without the overlap no later
	// catch-up would ever return it. Ten seconds is generous for a one-row
	// transaction. The price is only that a post may come back twice, which the
	// client absorbs (it keeps the newer copy).
	editedOverlapSeconds = 10
)

// ListGamePosts handles GET /api/tables/{id}/posts.
//
// Returns the unified game-wide chat feed (player messages, log entries,
// boundary markers). Four modes, chosen by query params:
//
//   - (none): the initial catch-up window (see buildInitialWindow).
//   - ?after=<id>: posts newer than <id>, capped at catchUpCap — reconnect
//     catch-up. has_more_after=true signals truncation.
//   - ?before=<id>&limit=N: a page of older posts ending just before <id>.
//   - ?around=<id>&limit=N: a window centred on <id>, for jump-to-anchor.
//
// Every mode returns the same envelope: {posts, has_more_before,
// has_more_after, last_read_post_id}. The reader's own posts carry the request id
// they were sent with (chatPost). The default and ?after= modes also add
// server_time (the database clock, read before the posts were), which a client
// keeps and sends back as edited_since.
//
// ?after= may carry ?edited_since=<server_time>&edited_from=<id>: the answer
// gains edited_posts, the posts with ids from <id> to <after> edited or deleted
// after <edited_since>, because either made while the client was disconnected is
// announced only by a WebSocket event it never got. The chat client sends 0 as
// edited_from: a page of older posts can have been read before a delete whose
// event was lost. edited_has_more=true means more than catchUpCap came back and
// the client should read its window again. Both are additions: a client that
// sends no edited_since gets the envelope it always did, plus a field it ignores.
//
// Visibility is the post list's, unchanged: any member of the game reads the
// whole feed (there is no per-post filtering to mirror), and the query is scoped
// to the same game_id. An edit only ever exists on a chat message, and its live
// event goes to every connection on the table, so nothing here is seen by
// anyone who couldn't already read the post.
func ListGamePosts(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		query := r.URL.Query()

		switch {
		case query.Get("after") != "":
			writeCatchUp(w, r, s.Q, gameID, player)

		case query.Get("before") != "":
			beforeID, err := strconv.ParseInt(query.Get("before"), 10, 64)
			if err != nil {
				respondErr(w, http.StatusBadRequest, "invalid before id")
				return
			}
			limit, err := parseLimit(query, defaultPageLimit, maxPageLimit)
			if err != nil {
				respondErr(w, http.StatusBadRequest, err.Error())
				return
			}
			posts, err := s.Q.ListGamePostsBefore(ctx, dbgen.ListGamePostsBeforeParams{
				GameID: gameID, ID: beforeID, Limit: int32(limit),
			})
			if err != nil {
				respondInternalErr(w, r, "could not load posts", err)
				return
			}
			reversePosts(posts)
			writePostWindow(w, r, ctx, s.Q, gameID, player, posts, nil)

		case query.Get("around") != "":
			aroundID, err := strconv.ParseInt(query.Get("around"), 10, 64)
			if err != nil {
				respondErr(w, http.StatusBadRequest, "invalid around id")
				return
			}
			limit, err := parseLimit(query, defaultPageLimit, maxPageLimit)
			if err != nil {
				respondErr(w, http.StatusBadRequest, err.Error())
				return
			}
			posts, err := postsAround(ctx, s.Q, gameID, aroundID, limit)
			if err != nil {
				respondInternalErr(w, r, "could not load posts", err)
				return
			}
			writePostWindow(w, r, ctx, s.Q, gameID, player, posts, nil)

		default:
			serverTime, err := s.Q.DatabaseNow(ctx)
			if err != nil {
				respondInternalErr(w, r, "could not read the clock", err)
				return
			}
			posts, err := buildInitialWindow(ctx, s.Q, gameID, player.LastReadPostID)
			if err != nil {
				respondInternalErr(w, r, "could not load posts", err)
				return
			}
			writePostWindow(w, r, ctx, s.Q, gameID, player, posts, nil, map[string]any{"server_time": serverTime.Time})
		}
	}
}

// postsAround is the window centred on anchorID, oldest first: up to half of limit
// ending at it, and half after it.
func postsAround(
	ctx context.Context, q *dbgen.Queries, gameID, anchorID int64, limit int,
) ([]dbgen.ScenePost, error) {
	half := int32(limit / 2)
	before, err := q.ListGamePostsBefore(ctx, dbgen.ListGamePostsBeforeParams{
		GameID: gameID, ID: anchorID + 1, Limit: half,
	})
	if err != nil {
		return nil, err
	}
	reversePosts(before)
	after, err := q.ListGamePostsAfterLimited(ctx, dbgen.ListGamePostsAfterLimitedParams{
		GameID: gameID, ID: anchorID, Limit: half,
	})
	if err != nil {
		return nil, err
	}
	return append(before, after...), nil
}

// writeCatchUp answers ?after=<id>: the posts newer than it, and, when the client
// sends edited_since and edited_from, the edits it missed (see ListGamePosts).
func writeCatchUp(w http.ResponseWriter, r *http.Request, q *dbgen.Queries, gameID int64, player *dbgen.Player) {
	ctx := r.Context()
	query := r.URL.Query()
	afterID, err := strconv.ParseInt(query.Get("after"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid after id")
		return
	}
	var (
		editedSince time.Time
		editedFrom  int64
		wantEdits   = query.Get("edited_since") != ""
	)
	if wantEdits {
		editedSince, err = time.Parse(time.RFC3339Nano, query.Get("edited_since"))
		if err != nil {
			respondErr(w, http.StatusBadRequest, "invalid edited_since")
			return
		}
		editedFrom, err = strconv.ParseInt(query.Get("edited_from"), 10, 64)
		if err != nil {
			respondErr(w, http.StatusBadRequest, "edited_from is required with edited_since")
			return
		}
	}
	// Read the clock BEFORE the posts: an edit that lands in between is
	// then in this response and returned again by the next catch-up
	// (harmless), instead of in neither.
	serverTime, err := q.DatabaseNow(ctx)
	if err != nil {
		respondInternalErr(w, r, "could not read the clock", err)
		return
	}
	posts, err := q.ListGamePostsAfterLimited(ctx, dbgen.ListGamePostsAfterLimitedParams{
		GameID: gameID, ID: afterID, Limit: catchUpCap,
	})
	if err != nil {
		respondInternalErr(w, r, "could not load posts", err)
		return
	}
	extra := map[string]any{"server_time": serverTime.Time}
	var edited []dbgen.ScenePost
	if wantEdits {
		edited, err = q.ListEditedPostsInRange(ctx, dbgen.ListEditedPostsInRangeParams{
			GameID: gameID, FromID: editedFrom, ToID: afterID,
			Since:          pgtype.Timestamptz{Time: editedSince, Valid: true},
			OverlapSeconds: editedOverlapSeconds,
			RowLimit:       catchUpCap + 1,
		})
		if err != nil {
			respondInternalErr(w, r, "could not load edited posts", err)
			return
		}
		extra["edited_has_more"] = len(edited) > catchUpCap
		if len(edited) > catchUpCap {
			edited = edited[:catchUpCap]
		}
	}
	writePostWindow(w, r, ctx, q, gameID, player, posts, edited, extra)
}

// buildInitialWindow implements the Phase 1b initial-window algorithm:
//
//  1. Base window = the newest initialWindowBase posts.
//  2. If lastRead is older than the base window's oldest post, the unread
//     span isn't fully covered by the base window — extend back to
//     initialWindowContext posts of read context before lastRead.
//  3. If that combined span would exceed initialWindowCap, give up on
//     showing full context and just return the newest initialWindowCap
//     posts (bounds the DOM at the cost of losing the oldest unread).
func buildInitialWindow(ctx context.Context, q *dbgen.Queries, gameID, lastRead int64) ([]dbgen.ScenePost, error) {
	base, err := q.ListGamePostsNewest(ctx, dbgen.ListGamePostsNewestParams{
		GameID: gameID, Limit: initialWindowBase,
	})
	if err != nil {
		return nil, err
	}
	reversePosts(base)
	if len(base) == 0 || lastRead >= base[0].ID {
		return base, nil
	}

	maxUnread := int32(initialWindowCap - initialWindowContext)
	unread, err := q.ListGamePostsAfterLimited(ctx, dbgen.ListGamePostsAfterLimitedParams{
		GameID: gameID, ID: lastRead, Limit: maxUnread + 1,
	})
	if err != nil {
		return nil, err
	}
	if int32(len(unread)) > maxUnread {
		newest, err := q.ListGamePostsNewest(ctx, dbgen.ListGamePostsNewestParams{
			GameID: gameID, Limit: initialWindowCap,
		})
		if err != nil {
			return nil, err
		}
		reversePosts(newest)
		return newest, nil
	}

	readContext, err := q.ListGamePostsBefore(ctx, dbgen.ListGamePostsBeforeParams{
		GameID: gameID, ID: lastRead + 1, Limit: initialWindowContext,
	})
	if err != nil {
		return nil, err
	}
	reversePosts(readContext)
	return append(readContext, unread...), nil
}

// writePostWindow computes the has_more_before/after flags relative to the
// returned posts' id bounds and writes the standard envelope. edited is nil for a
// read that didn't ask for the edits, and the field is then left out.
func writePostWindow(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	player *dbgen.Player,
	posts, edited []dbgen.ScenePost,
	extra ...map[string]any,
) {
	var bounds dbgen.GamePostWindowBoundsRow
	if len(posts) > 0 {
		var err error
		bounds, err = q.GamePostWindowBounds(ctx, dbgen.GamePostWindowBoundsParams{
			GameID: gameID, FirstID: posts[0].ID, LastID: posts[len(posts)-1].ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not check post window bounds", err)
			return
		}
	}
	ids, err := ownRequestIDs(ctx, q, player.ID, posts, edited)
	if err != nil {
		respondInternalErr(w, r, "could not load posts", err)
		return
	}
	out := map[string]any{
		"posts":             chatPosts(posts, ids),
		"has_more_before":   bounds.HasBefore,
		"has_more_after":    bounds.HasAfter,
		"last_read_post_id": player.LastReadPostID,
	}
	if edited != nil {
		out["edited_posts"] = chatPosts(edited, ids)
	}
	// Fields only some modes add (server_time): additions to the envelope, never
	// changes to its original four.
	for _, m := range extra {
		maps.Copy(out, m)
	}
	respond(w, http.StatusOK, out)
}

// reversePosts reverses a post slice in place (newest-first → oldest-first).
func reversePosts(posts []dbgen.ScenePost) {
	for i, j := 0, len(posts)-1; i < j; i, j = i+1, j-1 {
		posts[i], posts[j] = posts[j], posts[i]
	}
}

// parseLimit reads the "limit" query param, defaulting to def and capping
// at maxLimit. Returns an error for a non-positive or non-numeric value.
func parseLimit(query url.Values, def, maxLimit int) (int, error) {
	s := query.Get("limit")
	if s == "" {
		return def, nil
	}
	n, err := strconv.Atoi(s)
	if err != nil || n <= 0 {
		return 0, errors.New("invalid limit")
	}
	if n > maxLimit {
		n = maxLimit
	}
	return n, nil
}

// UpdateReadMarker handles PUT /api/tables/{id}/read-marker.
//
// Monotonic and private — see UpdateReadMarker (sqlc) for the
// GREATEST/clamp logic. No WS broadcast: the marker is per-player state,
// not something other players need to see live.
func UpdateReadMarker(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			LastReadPostID int64 `json:"last_read_post_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.LastReadPostID < 0 {
			respondErr(w, http.StatusBadRequest, "last_read_post_id must be non-negative")
			return
		}
		stored, err := s.Q.UpdateReadMarker(r.Context(), dbgen.UpdateReadMarkerParams{
			RequestedID: body.LastReadPostID,
			GameID:      gameID,
			PlayerID:    player.ID,
		})
		if err != nil {
			respondInternalErr(w, r, "could not update read marker", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"last_read_post_id": stored})
	}
}

// GetPostAnchor handles GET /api/tables/{id}/posts/anchor.
//
// Resolves a Public Record jump gesture to the post id that anchors it, so the
// client can `around`-fetch it even when it isn't in the currently loaded
// window. It is asked in one of two ways:
//
//   - a plan or scene line: a system_code plus exactly one of row, plan_id,
//     scene_id;
//   - a round or act pip (owner, 2026-12-27, DECISIONS "The Prologue's chat"):
//     prologue_round (1-3) or shake_up_act (esteem, knowledge, power), with no
//     code, since which line a round opens on is the server's to know.
//
// Nothing to land on is a 404 in both. A counter-propaganda with no "is
// resolving" line yet lands on its parent's line (spHandler.ResolvingAnchor).
//
// The answer is {post_id}. With window=1 it is also the window ?around=<post_id>
// gives (the same fields, at the default size), so a jump makes one trip to the
// server instead of two (owner, 2026-12-27, DECISIONS "The Prologue's chat"). A
// tab still on older code sends no window and asks ?around= itself.
func GetPostAnchor(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		find, problem := postAnchorLookup(s.Q, gameID, r.URL.Query())
		if problem != "" {
			respondErr(w, http.StatusBadRequest, problem)
			return
		}
		postID, err := find(r.Context())
		if err != nil {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "no matching post")
			return
		}
		found := map[string]any{"post_id": postID}
		if r.URL.Query().Get("window") != "1" {
			respond(w, http.StatusOK, found)
			return
		}
		posts, err := postsAround(r.Context(), s.Q, gameID, postID, defaultPageLimit)
		if err != nil {
			respondInternalErr(w, r, "could not load posts", err)
			return
		}
		writePostWindow(w, r, r.Context(), s.Q, gameID, player, posts, nil, found)
	}
}

// postAnchorLookup reads GetPostAnchor's query into the lookup it asks for. A
// non-empty problem says what is wrong with the query.
func postAnchorLookup(
	q *dbgen.Queries, gameID int64, query url.Values,
) (find func(context.Context) (int64, error), problem string) {
	if query.Has("prologue_round") {
		round, err := strconv.ParseInt(query.Get("prologue_round"), 10, 16)
		if err != nil || round < 1 || round > prologueRounds {
			return nil, "invalid prologue_round"
		}
		return func(ctx context.Context) (int64, error) {
			return q.FindPrologueRoundAnchor(ctx, dbgen.FindPrologueRoundAnchorParams{
				GameID: gameID, Round: int16(round),
			})
		}, ""
	}
	if query.Has("shake_up_act") {
		act := query.Get("shake_up_act")
		if !slices.Contains([]string{
			gamepkg.ShakeUpCategoryEsteem, gamepkg.ShakeUpCategoryKnowledge, gamepkg.ShakeUpCategoryPower,
		}, act) {
			return nil, "invalid shake_up_act"
		}
		return func(ctx context.Context) (int64, error) {
			return q.FindShakeUpActAnchor(ctx, dbgen.FindShakeUpActAnchorParams{GameID: gameID, Act: act})
		}, ""
	}

	code := query.Get("code")
	if code == "" {
		return nil, "code is required"
	}
	switch {
	case query.Get("row") != "":
		row, err := strconv.ParseInt(query.Get("row"), 10, 16)
		if err != nil {
			return nil, "invalid row"
		}
		rowNum := int16(row)
		return func(ctx context.Context) (int64, error) {
			return q.FindAnchorPostByRow(ctx, dbgen.FindAnchorPostByRowParams{
				GameID: gameID, SystemCode: &code, RowNumber: &rowNum,
			})
		}, ""
	case query.Get("plan_id") != "":
		planID, err := strconv.ParseInt(query.Get("plan_id"), 10, 64)
		if err != nil {
			return nil, "invalid plan_id"
		}
		return func(ctx context.Context) (int64, error) {
			id, err := q.FindAnchorPostByPlan(ctx, dbgen.FindAnchorPostByPlanParams{
				GameID: gameID, SystemCode: &code, PlanID: &planID,
			})
			// A counter-propaganda resolves before it has the line saying so.
			if code == "plan.resolving" && errors.Is(err, pgx.ErrNoRows) {
				return lateResolvingAnchor(ctx, q, gameID, planID)
			}
			return id, err
		}, ""
	case query.Get("scene_id") != "":
		sceneID, err := strconv.ParseInt(query.Get("scene_id"), 10, 64)
		if err != nil {
			return nil, "invalid scene_id"
		}
		return func(ctx context.Context) (int64, error) {
			return q.FindAnchorPostByScene(ctx, dbgen.FindAnchorPostBySceneParams{
				GameID: gameID, SystemCode: &code, SceneID: &sceneID,
			})
		}, ""
	default:
		return nil, "one of row, plan_id, scene_id is required"
	}
}

// CreatePlayerPost handles POST /api/tables/{id}/posts.
//
// Inserts a free-text player message into the game's chat feed and
// broadcasts it, with the request id it was sent under (chatPost). player_id, when
// the page sends it, is whose message it is: a mismatch with the signed-in seat is
// refused before the request id is claimed. Player messages are not pinned to a row or plan; the
// row_number/plan_id columns exist only for system-emitted entries. If a
// scene is active, the post is stamped with its scene_id — in-character or
// not (single-chronology decision, adr/CHAT_OVERHAUL_PLAN.md Phase 1e).
func CreatePlayerPost(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		key, ok := moveKey(w, r)
		if !ok {
			return
		}

		var body struct {
			Body              string `json:"body"`
			SpeakingAsAssetID int64  `json:"speaking_as_asset_id"`
			// Voice is "says" or "does", only on a post spoken as a peer
			// (owner, 2026-12-05); a peer post may omit it for now (NULL: a
			// plain in-character post). Quotes are added at render time, so
			// Body is stored exactly as typed.
			Voice string `json:"voice"`
			// PlayerID is the seat the page wrote it from; an old page sends none.
			PlayerID int64 `json:"player_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "That message couldn't be read.")
			return
		}
		// A login in another tab changes the cookie under a page still holding messages to
		// send, and the new account may sit at this table too: those words are not theirs.
		// A 401, like no login at all: it says nothing about an earlier try of the same id.
		if body.PlayerID != 0 && body.PlayerID != player.ID {
			respondErr(w, http.StatusUnauthorized, "You're signed in as someone else now.")
			return
		}
		// The page shows a refusal's words after "Not sent.", so each one a message of its own can
		// meet is a sentence, here and in what this handler calls.
		if len([]rune(strings.TrimSpace(body.Body))) > maxLongTextLen {
			respondErr(w, http.StatusBadRequest,
				fmt.Sprintf("That message is too long. The most is %d characters.", maxLongTextLen))
			return
		}
		text, ok := textField(w, "body", body.Body, maxLongTextLen)
		if !ok {
			return
		}
		body.Body = text
		if body.Body == "" {
			respondErr(w, http.StatusBadRequest, "That message is empty.")
			return
		}

		// A request that carries an Idempotency-Key claims it first, inside the transaction
		// (move_requests.go), and everything that depends on the board (the scene, the
		// persona, the mentions) is read after it: a copy of a post that already landed is
		// answered with that post (200) before the scene or the persona can refuse it (the
		// scene may have ended since), and a first copy that is refused burns nothing.
		ctx := r.Context()
		post, repeat, sceneMoved, err := createPostOnce(ctx, s, player, key, postDraft{
			Body: body.Body, SpeakingAsAssetID: body.SpeakingAsAssetID, Voice: body.Voice,
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		sent := chatPost{ScenePost: post, RequestID: key}
		if repeat {
			respond(w, http.StatusOK, map[string]any{"post": sent})
			return
		}
		// An in-character line in a turn scene is a move (move_ends_mute.go).
		if sceneMoved && post.SpeakingAsAssetID != nil {
			manager.NoteMoved(player.ID, time.Now())
		}

		if h, ok := manager.Get(gameID); ok {
			h.SendChat(ctx, model.EventScenePostCreated, model.ScenePostCreatedPayload{Post: sent})
		}
		// After the post: the row state joins the outbox only now, so the post
		// keeps its place in the feed (ADR-010, "Chat order").
		if sceneMoved {
			broadcastRowState(ctx, s.Q, manager, gameID)
		}
		respond(w, http.StatusCreated, map[string]any{"post": sent})
	}
}

// postDraft is what a player's chat post says, as it came in.
type postDraft struct {
	Body              string
	SpeakingAsAssetID int64
	Voice             string
}

// createPostOnce saves player's post in one transaction, with its key claimed first. repeat is
// true when the key was already used, and post is then the one the first copy made. sceneMoved is
// true when the post may have changed who a turn scene waits on: it was in character or armed a
// mention.
//
// Chat is not a move, so EndMuteOnMove passes this route by; an in-character line
// in a turn scene is one (DECISIONS "Who the scene waits on"), so it ends the
// player's mutes here (handler/mute.go). A repeat of a post already saved does not.
func createPostOnce(
	ctx context.Context, s *db.Store, player *dbgen.Player, key *pgtype.UUID, draft postDraft,
) (post dbgen.ScenePost, repeat, sceneMoved bool, err error) {
	gameID, playerID := player.GameID, player.ID
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		rowID, rep, cErr := claimMove(ctx, q, playerID, key, moveKindPost)
		if cErr != nil {
			return cErr
		}
		if rep {
			repeat = true
			post, cErr = repeatedPost(ctx, q, rowID, gameID)
			return cErr
		}

		scene, sErr := loadActiveScene(ctx, q, gameID)
		if sErr != nil {
			return fmt.Errorf("could not load active scene: %w", sErr)
		}
		if status, msg := validateSpeakingAs(ctx, q, gameID, playerID, draft.SpeakingAsAssetID, scene); status != 0 {
			return httpErr(status, msg)
		}
		voice, msg := parseVoice(draft.Voice, draft.SpeakingAsAssetID != 0)
		if msg != "" {
			return httpErr(http.StatusBadRequest, msg)
		}
		recipients, status, msg, mErr := resolveMentions(ctx, q, gameID, playerID, scene, draft.Body)
		if mErr != nil {
			return fmt.Errorf("could not resolve mentions: %w", mErr)
		}
		if status != 0 {
			return httpErr(status, msg)
		}

		var speakingAs *int64
		if draft.SpeakingAsAssetID != 0 {
			id := draft.SpeakingAsAssetID
			speakingAs = &id
		}
		var sceneID *int64
		if scene != nil {
			id := scene.ID
			sceneID = &id
		}

		// Before anything is written, so that two posts' answer changes can't deadlock.
		var turnSceneID int64
		if scene != nil && (speakingAs != nil || len(recipients) > 0) {
			locked, live, lErr := lockTurnScene(ctx, q, scene.ID)
			if lErr != nil {
				return fmt.Errorf("could not lock scene: %w", lErr)
			}
			if live {
				turnSceneID = locked.ID
			}
		}

		// The post, its ping bookkeeping and the scene's answers land together or not at all.
		var pErr error
		post, pErr = q.CreatePlayerMessage(ctx, dbgen.CreatePlayerMessageParams{
			GameID:             gameID,
			AuthorID:           &playerID,
			Body:               draft.Body,
			RowNumber:          nil,
			PlanID:             nil,
			SceneID:            sceneID,
			SpeakingAsAssetID:  speakingAs,
			Voice:              voice,
			MentionedPlayerIds: recipients,
		})
		if pErr != nil {
			return fmt.Errorf("could not save post: %w", pErr)
		}
		armed, pErr := q.InsertPostMentions(ctx, dbgen.InsertPostMentionsParams{
			PostID: post.ID, PlayerIds: recipients,
		})
		if pErr != nil {
			return fmt.Errorf("could not save post: %w", pErr)
		}
		if turnSceneID != 0 {
			sceneMoved, pErr = lineInTurnScene(ctx, q, turnSceneID, player, speakingAs != nil, armed)
			if pErr != nil {
				return fmt.Errorf("could not save post: %w", pErr)
			}
		}
		return recordMove(ctx, q, playerID, key, post.ID)
	})
	return post, repeat, sceneMoved, err
}

// lineInTurnScene is what a new post does in a live turn scene: it answers for
// its speaker when spoken in character, and calls back whoever it pings. moved
// reports that either happened.
//
// Speaking in character is a move there, so it ends the player's mutes. The test
// is inCharacter, not moved: table-talk that pings someone moves the scene too.
func lineInTurnScene(
	ctx context.Context, q *dbgen.Queries, sceneID int64, player *dbgen.Player, inCharacter bool, armed []int64,
) (moved bool, err error) {
	var speaker int64
	if inCharacter {
		speaker = player.ID
	}
	if moved, err = answerScenePost(ctx, q, sceneID, speaker, armed); err != nil {
		return false, err
	}
	if inCharacter {
		err = endMutesOnMove(ctx, q, player, time.Now())
	}
	return moved, err
}

// repeatedPost is the post a repeated send made, as it stands now (edited or deleted, if it
// was: a deleted one comes back without its words, never posted again). A key used in another
// game is refused.
func repeatedPost(ctx context.Context, q *dbgen.Queries, id, gameID int64) (dbgen.ScenePost, error) {
	post, err := q.GetScenePostByID(ctx, id)
	if err != nil {
		return dbgen.ScenePost{}, repeatedRow("post", err)
	}
	if post.GameID != gameID {
		return dbgen.ScenePost{}, httpErr(http.StatusConflict, "That request was already used at another table.")
	}
	return post, nil
}

// postScene is the scene a post was written in, nil for a post written outside
// any scene. Peer tokens in an edit resolve against it, not against the scene
// that is active now: create resolved them against the active scene and stamped
// it on the post, so an edit that reads the same scene reaches the same people.
// Reading "the active scene" instead made a typo fix after the scene ended
// resolve every peer token to nobody and quietly withdraw the ping; only the
// author changing the tokens should change who is pinged. A post written
// outside any scene has no peers to resolve, as at create.
func postScene(ctx context.Context, q *dbgen.Queries, post dbgen.ScenePost) (*dbgen.Scene, error) {
	if post.SceneID == nil {
		return nil, nil
	}
	sc, err := q.GetSceneByID(ctx, *post.SceneID)
	if err != nil {
		return nil, err
	}
	return &sc, nil
}

// The refusals of an edit or a delete (owner, 2026-12-23), one line each however
// the window closed (a new row, the Shake-Up, the game ending), as secrets do. A
// message with no window (written before windows were recorded) may have seen no
// new row at all, so it has its own. frontend/src/lib/chat/chatEdit.ts says the same
// words where it doesn't offer the button.
const (
	editWindowClosed   = "A new row has started, so this message can no longer be changed."
	deleteWindowClosed = "A new row has started, so this message can no longer be deleted."
	editPredates       = "This message is from before older messages could be changed or deleted."
	deletePredates     = "This message is from before messages could be deleted."
	editDeleted        = "That message was deleted."
)

// ownChatMessage loads postID as one of playerID's chat messages in this game
// (the meaning in EditPlayerMessage), answering 404 when it isn't one. It may be
// deleted: each caller says what that means.
func ownChatMessage(
	w http.ResponseWriter, r *http.Request, q *dbgen.Queries, gameID, playerID int64,
) (dbgen.ScenePost, bool) {
	postID, err := strconv.ParseInt(chi.URLParam(r, "postID"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid post id")
		return dbgen.ScenePost{}, false
	}
	post, err := q.GetScenePostByID(r.Context(), postID)
	if err != nil || post.GameID != gameID || post.SystemCode != nil ||
		post.PlanID != nil || post.RowNumber != nil ||
		post.AuthorID == nil || *post.AuthorID != playerID {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "no such message of yours")
		return dbgen.ScenePost{}, false
	}
	return post, true
}

// EditPlayerPost handles PATCH /api/tables/{id}/posts/{postID}.
//
// Body: {"body": "...", "voice": "says"|"does"}. Owner rulings 2026-12-05 and
// 2026-12-23 ("Editing a chat message"): you may edit your own message until the
// next row begins, and always your latest one; the persona never changes. So:
//
//   - 404 when the post isn't a message of yours in this game.
//   - 409 editDeleted when you deleted it.
//   - 409 editWindowClosed when its window has closed and it isn't your latest
//     (editPredates for a message with no window).
//     The rule is the WHERE clause of the one UPDATE (EditPlayerMessage), so a
//     new post, a delete or a second edit racing this one cannot slip between a
//     check and the write.
//   - speaking_as_asset_id is not accepted: the persona is part of what happened.
//   - voice follows the create rule (only on a peer's post, "says" or "does")
//     and may change: it is how the words read, not who spoke. Omitting it
//     keeps the stored value.
//   - mentions are recomputed in the same transaction. A ping added by the
//     edit is armed only for a target who hasn't read past this message
//     (InsertPostMentions); one the edit drops is withdrawn if not yet announced.
//
// Broadcasts scene_post.edited with the whole post. An edit is a player's chat,
// not a board change, so the board-log guard needs no allow-list entry: its
// snapshot holds board tables only, and scene_posts is the log it counts.
func EditPlayerPost(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			Body  string `json:"body"`
			Voice string `json:"voice"`
		}
		dec := json.NewDecoder(r.Body)
		// Refuse a persona change loudly rather than ignore it.
		dec.DisallowUnknownFields()
		if err := dec.Decode(&body); err != nil {
			if strings.HasPrefix(err.Error(), "json: unknown field") {
				respondErr(w, http.StatusBadRequest, "only body and voice can be edited")
				return
			}
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "body", body.Body, maxLongTextLen)
		if !ok {
			return
		}
		if text == "" {
			respondErr(w, http.StatusBadRequest, "body is required")
			return
		}

		ctx := r.Context()
		existing, ok := ownChatMessage(w, r, s.Q, gameID, player.ID)
		if !ok {
			return
		}
		// Before voice is read against the persona, which a delete blanks.
		if existing.DeletedAt.Valid {
			respondErr(w, http.StatusConflict, editDeleted)
			return
		}
		voice, msg := parseVoice(body.Voice, existing.SpeakingAsAssetID != nil)
		if msg != "" {
			respondErr(w, http.StatusBadRequest, msg)
			return
		}
		scene, err := postScene(ctx, s.Q, existing)
		if err != nil {
			respondInternalErr(w, r, "could not load the post's scene", err)
			return
		}
		recipients, status, msg, err := resolveMentions(ctx, s.Q, gameID, player.ID, scene, text)
		if err != nil {
			respondInternalErr(w, r, "could not resolve mentions", err)
			return
		}
		if status != 0 {
			respondErr(w, status, msg)
			return
		}

		post, sceneMoved, err := saveEdit(ctx, s, scene, dbgen.EditPlayerMessageParams{
			PostID: existing.ID, GameID: gameID, AuthorID: player.ID,
			Body: text, Voice: voice, MentionedPlayerIds: recipients,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Which of the two refused it: a delete can land between the read and the write.
			now, gErr := s.Q.GetScenePostByID(ctx, existing.ID)
			if gErr != nil {
				respondInternalErr(w, r, "could not load the message", gErr)
				return
			}
			if now.DeletedAt.Valid {
				respondErr(w, http.StatusConflict, editDeleted)
				return
			}
			if now.ChatWindow == nil {
				respondErr(w, http.StatusConflict, editPredates)
				return
			}
			respondErr(w, http.StatusConflict, editWindowClosed)
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not edit post", err)
			return
		}

		if h, ok := manager.Get(gameID); ok {
			h.SendChat(ctx, model.EventScenePostEdited, model.ScenePostEditedPayload{Post: post})
		}
		if sceneMoved {
			broadcastRowState(ctx, s.Q, manager, gameID)
		}
		respond(w, http.StatusOK, map[string]any{"post": post})
	}
}

// DeletePlayerPost handles DELETE /api/tables/{id}/posts/{postID}: delete your
// own chat message (owner, 2026-12-23), only until the next row begins, with no
// exception for the latest one.
//
//   - 404 when the post isn't a message of yours in this game.
//   - 200 with the post when it is already deleted (a repeat, or a second tab):
//     nothing changes and nothing is broadcast.
//   - 409 deleteWindowClosed when its window has closed (deletePredates for a
//     message with no window).
//
// What it does, in one transaction: blank the message and keep the row
// (DeletePlayerMessage), withdraw the pings not yet announced (an announced one
// leads to the faint line), and, for an in-character line in a live turn scene,
// hand back what speaking had cleared (NoteSceneLineDeleted). A player a mention
// in this message called back stays called, as when an edit removes one.
//
// Broadcasts scene_post.edited with the deleted post, so live and catch-up take
// the same path. No action-log line: like an edit, it is chat, not the board.
func DeletePlayerPost(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		existing, ok := ownChatMessage(w, r, s.Q, gameID, player.ID)
		if !ok {
			return
		}
		if existing.DeletedAt.Valid {
			respond(w, http.StatusOK, map[string]any{"post": existing})
			return
		}

		ctx := r.Context()
		post, sceneMoved, err := saveDelete(ctx, s, existing, dbgen.DeletePlayerMessageParams{
			PostID: existing.ID, GameID: gameID, AuthorID: player.ID,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Two deletes can both read a live message: the loser finds it deleted.
			now, gErr := s.Q.GetScenePostByID(ctx, existing.ID)
			if gErr != nil {
				respondInternalErr(w, r, "could not load the message", gErr)
				return
			}
			if now.DeletedAt.Valid {
				respond(w, http.StatusOK, map[string]any{"post": now})
				return
			}
			if now.ChatWindow == nil {
				respondErr(w, http.StatusConflict, deletePredates)
				return
			}
			respondErr(w, http.StatusConflict, deleteWindowClosed)
			return
		}
		if err != nil {
			respondInternalErr(w, r, "could not delete post", err)
			return
		}

		if h, ok := manager.Get(gameID); ok {
			h.SendChat(ctx, model.EventScenePostEdited, model.ScenePostEditedPayload{Post: post})
		}
		if sceneMoved {
			broadcastRowState(ctx, s.Q, manager, gameID)
		}
		respond(w, http.StatusOK, map[string]any{"post": post})
	}
}

// saveDelete deletes a message and what hangs off it in one transaction.
// pgx.ErrNoRows means it is already deleted or its window has closed. before is
// the message as it was read: the deleted row no longer says whether it was in
// character. sceneMoved is true when a turn scene may now wait on someone else.
func saveDelete(
	ctx context.Context, s *db.Store, before dbgen.ScenePost, del dbgen.DeletePlayerMessageParams,
) (post dbgen.ScenePost, sceneMoved bool, err error) {
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		// Before anything is written, as a post does, so that the two can't deadlock.
		var turnSceneID int64
		if before.SpeakingAsAssetID != nil && before.SceneID != nil {
			locked, live, lErr := lockTurnScene(ctx, q, *before.SceneID)
			if lErr != nil {
				return lErr
			}
			if live {
				turnSceneID = locked.ID
			}
		}
		var err error
		if post, err = q.DeletePlayerMessage(ctx, del); err != nil {
			return err
		}
		// Nobody left pinged: every ping not yet announced is withdrawn.
		if err := q.DeleteUnannouncedPostMentionsExcept(ctx, dbgen.DeleteUnannouncedPostMentionsExceptParams{
			PostID: del.PostID, PlayerIds: nil,
		}); err != nil {
			return err
		}
		if turnSceneID == 0 {
			return nil
		}
		sceneMoved = true
		return q.NoteSceneLineDeleted(ctx, dbgen.NoteSceneLineDeletedParams{
			SceneID: turnSceneID, PlayerID: del.AuthorID,
		})
	})
	return post, sceneMoved, err
}

// saveEdit writes an edit, its mentions and what they do to the scene in one
// transaction. pgx.ErrNoRows means the message has been deleted, or its window
// has closed and it isn't the author's latest.
// sceneMoved is true when the edit changed who a turn scene waits on.
func saveEdit(
	ctx context.Context, s *db.Store, scene *dbgen.Scene, edit dbgen.EditPlayerMessageParams,
) (post dbgen.ScenePost, sceneMoved bool, err error) {
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		// The post's own scene, which may have ended since it was written.
		var turnSceneID int64
		if scene != nil && len(edit.MentionedPlayerIds) > 0 {
			locked, live, lErr := lockTurnScene(ctx, q, scene.ID)
			if lErr != nil {
				return lErr
			}
			if live {
				turnSceneID = locked.ID
			}
		}
		var err error
		if post, err = q.EditPlayerMessage(ctx, edit); err != nil {
			return err
		}
		if err := q.DeleteUnannouncedPostMentionsExcept(ctx, dbgen.DeleteUnannouncedPostMentionsExceptParams{
			PostID: edit.PostID, PlayerIds: edit.MentionedPlayerIds,
		}); err != nil {
			return err
		}
		armed, err := q.InsertPostMentions(ctx, dbgen.InsertPostMentionsParams{
			PostID: edit.PostID, PlayerIds: edit.MentionedPlayerIds,
		})
		if err != nil || turnSceneID == 0 {
			return err
		}
		// A mention an edit adds counts whenever it pings. One it takes away
		// leaves the answer as the mention left it.
		sceneMoved, err = answerScenePost(ctx, q, turnSceneID, 0, armed)
		return err
	})
	return post, sceneMoved, err
}

// RewindReadMarker handles POST /api/tables/{id}/read-marker/rewind.
//
// Body: {"post_id": N}. "Unread from here" (owner, 2026-12-05): moves the
// caller's read marker back to N-1, so post N and everything after it counts as
// unread again. PUT /read-marker stays monotonic; this is the only way back. It
// only ever lowers the marker, and only for a post in this game: a post that
// isn't, or a 404, otherwise 200 {"last_read_post_id": <marker now>}, which is
// the unchanged marker when it was already at or before N-1.
func RewindReadMarker(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			PostID int64 `json:"post_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.PostID <= 0 {
			respondErr(w, http.StatusBadRequest, "post_id is required")
			return
		}
		ctx := r.Context()
		post, err := s.Q.GetScenePostByID(ctx, body.PostID)
		if err != nil || post.GameID != gameID {
			respondLookup(r.Context(), w, err, http.StatusNotFound, "no such post in this game")
			return
		}
		marker, err := s.Q.RewindReadMarker(ctx, dbgen.RewindReadMarkerParams{
			PostID: body.PostID, PlayerID: player.ID,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			// Already at or before N-1: nothing to lower.
			marker, err = player.LastReadPostID, nil
		}
		if err != nil {
			respondInternalErr(w, r, "could not rewind read marker", err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"last_read_post_id": marker})
	}
}

// EmitSystemPost inserts a system-authored post into the chat feed and
// broadcasts the resulting post over the table's WebSocket hub. Used by
// transition handlers (row.advanced, phase.changed, plan lifecycle, scene
// ended, etc.) and by future action-log emission points.
//
// severity is the integer scale from model/severity.go — use SeverityBoundary
// for structural anchors the Public Record sidebar jumps to (row.advanced,
// scene.started, plan.prepared), and the lower tiers for log-only events.
//
// rowNumber, planID, and sceneID are optional anchors used by the rail's
// jump-to-anchor gestures; pass nil when not applicable. data is an
// optional JSON-encodable payload stored as JSONB; its schema is determined
// by systemCode.
//
// On error, the post is dropped (with a server-side warning) — the chat log is
// best-effort metadata, not load-bearing for game state, and we don't want a
// chat-write failure to roll back the actual transition. The warning exists
// because a fully silent drop hid a real bug for a long time: rowNumber is
// FK-checked against public_record_rows, so any anchor outside rows 1–13
// vanished without trace. Pass row anchors through logRow (system_posts.go).
func EmitSystemPost(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	systemCode string,
	severity int32,
	body string,
	rowNumber *int16,
	planID *int64,
	sceneID *int64,
	data any,
) {
	if post, ok := writeSystemPost(ctx, q, gameID, systemCode, severity, body, rowNumber, planID, sceneID, data); ok {
		broadcastSystemPost(ctx, manager, gameID, post)
	}
}

// writeSystemPost is EmitSystemPost without the broadcast: it writes the post and
// returns it, so a caller that needs the row (the join's read marker) can have it.
// ok is false when the post was dropped (with its warning). The caller decides
// what a drop means; EmitSystemPost treats it as best-effort.
func writeSystemPost(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	systemCode string,
	severity int32,
	body string,
	rowNumber *int16,
	planID *int64,
	sceneID *int64,
	data any,
) (dbgen.ScenePost, bool) {
	body, refs := normalizeLogBody(body)
	raw, ok := encodeSystemData(ctx, systemCode, gameID, data, refs)
	if !ok {
		return dbgen.ScenePost{}, false
	}
	post, err := q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
		GameID:     gameID,
		Body:       body,
		RowNumber:  rowNumber,
		PlanID:     planID,
		SceneID:    sceneID,
		Severity:   severity,
		SystemCode: &systemCode,
		SystemData: raw,
	})
	if err != nil {
		warnSystemPostDropped(ctx, systemCode, gameID, rowNumber, planID, sceneID, err)
		return dbgen.ScenePost{}, false
	}
	return post, true
}

// systemPostLine is one of a run of system posts written together.
type systemPostLine struct {
	code     string
	severity int32
	body     string
	data     any
}

// writeSystemPosts is EmitSystemPost for lines that are written back to back
// while the table waits for the next step: one statement for the lot, where each
// was a round trip. The lines share a row anchor and have no plan or scene. It
// returns the posts written, oldest first, and announces none: the caller
// broadcasts them (broadcastSystemPost), so that it can send other events between.
//
// Failure keeps EmitSystemPost's rule, line by line: a statement that fails wrote
// nothing, so each line is then posted alone and only the ones that fail are
// dropped, each with its warning.
func writeSystemPosts(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	rowNumber *int16,
	lines []systemPostLine,
) []dbgen.ScenePost {
	type row struct {
		Body       string          `json:"body"`
		Severity   int32           `json:"severity"`
		SystemCode string          `json:"system_code"`
		SystemData json.RawMessage `json:"system_data"`
	}
	rows := make([]row, 0, len(lines))
	for _, l := range lines {
		body, refs := normalizeLogBody(l.body)
		raw, ok := encodeSystemData(ctx, l.code, gameID, l.data, refs)
		if !ok {
			continue
		}
		rows = append(rows, row{Body: body, Severity: l.severity, SystemCode: l.code, SystemData: raw})
	}

	encoded, err := json.Marshal(rows)
	if err == nil {
		var posts []dbgen.ScenePost
		posts, err = q.CreateSystemPosts(ctx, dbgen.CreateSystemPostsParams{
			GameID: gameID, RowNumber: rowNumber, Posts: encoded,
		})
		if err == nil {
			// Ids follow the lines' order; RETURNING's order is not promised.
			slices.SortFunc(posts, func(a, b dbgen.ScenePost) int { return cmp.Compare(a.ID, b.ID) })
			return posts
		}
	}
	loggerFromContext(ctx).WarnContext(ctx, "chat log batch failed; posting its lines one at a time",
		"game_id", gameID, "row_number", rowNumber, "lines", len(rows), "err", err)

	posts := make([]dbgen.ScenePost, 0, len(rows))
	for _, r := range rows {
		post, err := q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
			GameID:     gameID,
			Body:       r.Body,
			RowNumber:  rowNumber,
			Severity:   r.Severity,
			SystemCode: &r.SystemCode,
			SystemData: r.SystemData,
		})
		if err != nil {
			warnSystemPostDropped(ctx, r.SystemCode, gameID, rowNumber, nil, nil, err)
			continue
		}
		posts = append(posts, post)
	}
	return posts
}

// encodeSystemData marshals a system post's payload, with the asset_refs of the names in its
// body (log_assets.go); ok is false (after a warning) when it cannot be encoded, and the post
// is dropped.
func encodeSystemData(
	ctx context.Context, systemCode string, gameID int64, data any, refs []assetRef,
) (raw []byte, ok bool) {
	if data == nil && len(refs) == 0 {
		return nil, true
	}
	raw, err := marshalSystemData(data, refs)
	if err != nil {
		loggerFromContext(ctx).WarnContext(ctx, "chat log post dropped: system_data not JSON-encodable",
			"system_code", systemCode, "game_id", gameID, "err", err)
		return nil, false
	}
	return raw, true
}

// marshalSystemData is data as a JSON object, with "asset_refs" added when there are any.
func marshalSystemData(data any, refs []assetRef) ([]byte, error) {
	raw, err := json.Marshal(data)
	if err != nil || len(refs) == 0 {
		return raw, err
	}
	fields := map[string]json.RawMessage{}
	if data != nil {
		if err := json.Unmarshal(raw, &fields); err != nil {
			return nil, err
		}
	}
	if fields["asset_refs"], err = json.Marshal(refs); err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

func warnSystemPostDropped(
	ctx context.Context, systemCode string, gameID int64, rowNumber *int16, planID, sceneID *int64, err error,
) {
	loggerFromContext(ctx).WarnContext(ctx, "chat log post dropped: insert failed",
		"system_code", systemCode, "game_id", gameID,
		"row_number", rowNumber, "plan_id", planID, "scene_id", sceneID,
		"err", err)
}

func broadcastSystemPost(ctx context.Context, manager *hub.Manager, gameID int64, post dbgen.ScenePost) {
	if h, ok := manager.Get(gameID); ok {
		h.SendEvent(ctx, model.EventScenePostCreated, model.ScenePostCreatedPayload{Post: post})
	}
}

// lateResolvingAnchor is where the record lands for a plan with no "is resolving" line
// yet (LateResolvingLine). pgx.ErrNoRows when the plan has nowhere else to land.
func lateResolvingAnchor(ctx context.Context, q *dbgen.Queries, gameID, planID int64) (int64, error) {
	plan, err := q.GetPlanByID(ctx, planID)
	if err != nil {
		return 0, err
	}
	if h, ok := GetHandler(plan.PlanType); ok {
		if late, has := h.(LateResolvingLine); has {
			return late.ResolvingAnchor(ctx, q, gameID, &plan)
		}
	}
	return 0, pgx.ErrNoRows
}
