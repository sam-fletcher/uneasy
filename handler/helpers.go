package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/go-chi/chi/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
)

// fanOut returns a runner for a set of independent reads and the function
// that waits for them. On a pool-backed q the reads run concurrently — one
// round trip to a remote database instead of one per read — and on a
// transaction-bound q (which pgx will not share across goroutines) they run
// inline, in order, so the same code is correct from inside InTx.
//
// Reads must be independent: each writes its own result and error variables,
// and nothing looks at them before wait returns.
func fanOut(q *dbgen.Queries) (run func(func()), wait func()) {
	if !db.PoolBacked(q) {
		return func(f func()) { f() }, func() {}
	}
	var wg sync.WaitGroup
	return func(f func()) { wg.Go(f) }, wg.Wait
}

// Length caps (runes, after trimming) for free-text fields. Counts (e.g.
// maxMarginalia) are capped separately; these bound the SIZE of each entry
// against a hostile client sending an oversized body.
//
// The first three are PRODUCT limits, each read off the narrowest surface
// that has to render the value in full — not "generous enough that no honest
// player ever hits them". The rest are anti-abuse bounds.
const (
	// The player name has to fit the table header's pill strip, shared
	// between up to five players. Mirrored in
	// frontend/src/lib/textLimits.ts (USERNAME), which explains the 20.
	maxUsernameLen = 20
	maxEmailLen    = 254
	// maxAssetNameLen bounds a player-authored name: assets/peers, titles,
	// festivity resources, decree resources. Like maxUsernameLen this is a
	// PRODUCT limit read off a surface, not an anti-abuse bound. Mirrored in
	// frontend/src/lib/textLimits.ts (NAME), which explains the 50.
	maxAssetNameLen = 50
	// maxMarginaliaLen bounds a single marginalia entry and prologue card
	// text. Also a product limit; see textLimits.ts (MARGINALIA) for the 160.
	maxMarginaliaLen = 160
	// maxSceneTimeNoteLen bounds a scene's custom "another time" note. Matches
	// game.MaxCustomLocationLen and maxAssetNameLen: the public-record entry
	// concatenates all three as "Scene: <main character> at <location>,
	// <time>", so the where and the when get the same budget as the who.
	//
	// It does not buy a line guarantee — that's layout, not cap. Measured in
	// the record rail across 64 realistic combinations with the main-character
	// name at its cap: at 252px (the 360+ overlay and the docked desktop
	// panel) 50/50 runs 5 lines, and 40/40 would hold 4 — but at 236px (a
	// 344px screen, below the 360 band) even 40/40 runs to 5. Since neither
	// cap guarantees four lines, the caps stay consistent with each other and
	// the rail is left to wrap.
	maxSceneTimeNoteLen = 50
	// maxToneTopicLen bounds a custom tone topic. A topic is allowed to grow
	// its tile rather than clip, so this is a bound on how tall it may get:
	// in the 114px tone-grid column, 65 runes wraps to 5 lines (~95px, about
	// double the 44px base tile). The 41 built-in topics all fit the natural
	// 2-line tile — the longest, "Distressing medicine" and "Real-world
	// religions", are 20 characters each.
	// Mirrored in textLimits.ts (TONE_TOPIC).
	maxToneTopicLen = 65
	// maxRecordLineLen bounds the line that ends a scene on the Public Record.
	// Two lines of the record's 14px text hold about 76 characters at 375px, so 75
	// fits; the record still cuts a longer line after two (a proportional font can
	// overflow even 75, and plan entries run longer). The owner's ruling, DECISIONS,
	// "Setting a scene: prompts and suggestions". Mirrored in textLimits.ts (RECORD_LINE).
	maxRecordLineLen = 75
	// maxNarrativeLen bounds secrets, scene/record summaries, prep notes, and
	// other plan-resolution free text (questions, answers, declared truths,
	// war terms).
	maxNarrativeLen = 1000
	// maxLongTextLen bounds chat posts, laws, rumors, and chronicle scenes.
	maxLongTextLen = 5000
)

// textField trims value and, if it exceeds maxLen runes, writes a 400 naming
// the field and the limit and returns ok=false. Otherwise returns the trimmed
// value. Does not enforce non-emptiness — callers that require a non-empty
// field already check that separately.
func textField(w http.ResponseWriter, name, value string, maxLen int) (string, bool) {
	trimmed := strings.TrimSpace(value)
	if len([]rune(trimmed)) > maxLen {
		respondErr(w, http.StatusBadRequest, fmt.Sprintf("%s must be at most %d characters", name, maxLen))
		return "", false
	}
	return trimmed, true
}

// textFieldSlice applies textField to every marginalia entry in values,
// stopping (and having already written the 400) at the first one that's too
// long.
func textFieldSlice(w http.ResponseWriter, values []string, maxLen int) ([]string, bool) {
	out := make([]string, len(values))
	for i, v := range values {
		trimmed, ok := textField(w, "marginalia", v, maxLen)
		if !ok {
			return nil, false
		}
		out[i] = trimmed
	}
	return out, true
}

// parseGamePlayer extracts the game ID from the "{id}" URL param and loads
// the calling account's player row at that game. Writes the appropriate
// error response and returns ok=false on failure.
func parseGamePlayer(w http.ResponseWriter, r *http.Request, q *dbgen.Queries) (int64, *dbgen.Player, bool) {
	gameID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid table id")
		return 0, nil, false
	}
	player, ok := requirePlayerInGame(w, r, q, gameID)
	if !ok {
		return 0, nil, false
	}
	return gameID, player, true
}

// parseGamePlayerGame is parseGamePlayer for handlers that also need the game
// row: one joined lookup (GetPlayerAndGameByAccount) instead of the player
// lookup followed by GetGameByID. Against a remote database that second
// serial trip was ~25ms on every table route that read the game, which is
// most of them. Same error responses as parseGamePlayer; the "table not
// found" arm collapses into 403, since a game with no seat for the caller
// and a game that doesn't exist look the same from where they stand.
func parseGamePlayerGame(w http.ResponseWriter, r *http.Request, q *dbgen.Queries) (dbgen.Game, *dbgen.Player, bool) {
	gameID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid table id")
		return dbgen.Game{}, nil, false
	}
	account, ok := requireAccount(w, r)
	if !ok {
		return dbgen.Game{}, nil, false
	}
	row, err := q.GetPlayerAndGameByAccount(r.Context(), dbgen.GetPlayerAndGameByAccountParams{
		AccountID: account.ID,
		GameID:    gameID,
	})
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusForbidden, "not a member of this table")
		return dbgen.Game{}, nil, false
	}
	appMiddleware.NoteSeat(r.Context(), &row.Player)
	return row.Game, &row.Player, true
}

// requirePlayerInGame loads the calling account's player row at gameID,
// or writes 401/403 and returns ok=false. Use when the gameID has already
// been resolved from a sub-resource (asset, plan, roll, ...).
func requirePlayerInGame(w http.ResponseWriter, r *http.Request, q *dbgen.Queries, gameID int64) (*dbgen.Player, bool) {
	account, ok := requireAccount(w, r)
	if !ok {
		return nil, false
	}
	player, err := appMiddleware.LoadPlayer(r.Context(), q, account.ID, gameID)
	if err != nil {
		respondNotMember(r.Context(), w, err)
		return nil, false
	}
	return player, true
}

// codeNotMember marks the refusal of somebody with no seat at the table, beside its words. It
// shares its 403 with refusals that changing the request can fix ("isn't yours to speak for"),
// and the chat offers Edit only for those (frontend lib/chat/chatOutbox).
const codeNotMember = "not_member"

// respondNotMember answers a seat lookup that failed: 403 with codeNotMember when there is no
// seat, 500 when it couldn't be read.
func respondNotMember(ctx context.Context, w http.ResponseWriter, err error) {
	status, msg := lookupStatus(ctx, err, http.StatusForbidden, "You're not a member of this table.")
	answer := map[string]string{"error": msg}
	if status == http.StatusForbidden {
		answer["code"] = codeNotMember
	}
	respond(w, status, answer)
}

// requireAccount returns the signed-in account. Without one it answers and
// returns ok=false: 401 when nobody is signed in, 500 when the session couldn't
// be read, so a signed-in player is never told to log in again for that.
func requireAccount(w http.ResponseWriter, r *http.Request) (*appMiddleware.Account, bool) {
	if account := appMiddleware.AccountFromContext(r.Context()); account != nil {
		return account, true
	}
	respondLookup(r.Context(), w, appMiddleware.SessionErr(r.Context()), http.StatusUnauthorized, "Log in first.")
	return nil, false
}

// decodeOptionalBody reads a JSON request body that may be absent into v. An empty body
// (io.EOF) leaves v as it was; any other decode error is refused with 400 and false is
// returned. Half a body is not an empty one: a phone that drops mid-send leaves one, and
// reading it as "no body" ran the move without what the player had put in it. A guard
// (TestRequestBodiesThatFailToDecodeAreRefused) fails a decode whose error is thrown away.
func decodeOptionalBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil && !errors.Is(err, io.EOF) {
		respondErr(w, http.StatusBadRequest, "invalid JSON")
		return false
	}
	return true
}
