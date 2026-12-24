package handler

// feedback.go — the two intakes that share the feedback_submissions table
// (adr/FEEDBACK_AND_RESET_PLAN.md): a login-gated feedback form and a
// logged-out "locked out?" password-reset request. Both notify a private
// Discord channel (notify.go) best-effort, after the DB commit.
//
// Feedback bodies are free text and may quote in-game secrets — they must
// never reach the in-game action log (no EmitSystemPost anywhere here).

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5/pgtype"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// feedbackRateLimit caps feedback submissions per account within the
// CountRecentFeedbackByAccount window (1 hour) — a DB count instead of new
// middleware state, since feedback traffic is low-volume by nature.
const feedbackRateLimit = 5

// CreateFeedback handles POST /api/feedback (session-authed).
//
// Body: {"body": "...", "contact": "..."?, "game_id": ...?, "route": "..."?, "phase": "..."?}
// A request with an Idempotency-Key is sent once however often it arrives (move_requests.go):
// a repeat answers 200 with the first copy's submission, without counting against the rate
// limit or notifying again.
//
// Auto-captures the account and User-Agent server-side; route/phase/game_id
// are client-supplied context for the "where were they" line in Discord.
// notify is called once the row is committed and must not block (see
// FeedbackNotifier); main passes NotifyDiscord.
func CreateFeedback(s *db.Store, notify FeedbackNotifier) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		acct, ok := requireAccount(w, r)
		if !ok {
			return
		}

		key, ok := moveKey(w, r)
		if !ok {
			return
		}

		var reqBody struct {
			Body    string `json:"body"`
			Contact string `json:"contact"`
			GameID  *int64 `json:"game_id"`
			Route   string `json:"route"`
			Phase   string `json:"phase"`
		}
		if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		body, ok := textField(w, "body", reqBody.Body, maxNarrativeLen)
		if !ok {
			return
		}
		if body == "" {
			respondErr(w, http.StatusBadRequest, "body is required")
			return
		}
		contact, ok := textField(w, "contact", reqBody.Contact, maxEmailLen)
		if !ok {
			return
		}
		route, ok := textField(w, "route", reqBody.Route, maxEmailLen)
		if !ok {
			return
		}
		phase, ok := textField(w, "phase", reqBody.Phase, maxEmailLen)
		if !ok {
			return
		}

		ctx := r.Context()
		contextJSON, err := json.Marshal(map[string]string{
			"route":      route,
			"phase":      phase,
			"user_agent": r.UserAgent(),
		})
		if err != nil {
			respondInternalErr(w, r, "could not encode feedback context", err)
			return
		}

		sub, repeat, err := saveFeedback(ctx, s, key, dbgen.InsertFeedbackSubmissionParams{
			Kind:      model.FeedbackKindFeedback,
			AccountID: &acct.ID,
			GameID:    reqBody.GameID,
			Body:      body,
			Contact:   nilIfEmpty(contact),
			Context:   contextJSON,
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if repeat {
			respond(w, http.StatusOK, map[string]any{"submission": sub})
			return
		}

		gameLabel := ""
		if sub.GameID != nil {
			gameLabel = fmt.Sprintf("game #%d", *sub.GameID)
		}
		notify(model.FeedbackKindFeedback, acct.Username, gameLabel, route, body, contact)

		respond(w, http.StatusCreated, map[string]any{"submission": sub})
	}
}

// saveFeedback stores one account's feedback in a transaction, under its hourly limit. With
// repeat true, the key was already used to store sub, and nothing was written.
func saveFeedback(
	ctx context.Context, s *db.Store, key *pgtype.UUID, params dbgen.InsertFeedbackSubmissionParams,
) (sub dbgen.FeedbackSubmission, repeat bool, err error) {
	accountID := *params.AccountID
	err = s.InTx(ctx, func(q *dbgen.Queries) error {
		// First, so a repeat of a send that landed is never refused by the limit.
		rowID, rep, cErr := claimAccountMove(ctx, q, accountID, key, moveKindFeedback)
		if cErr != nil {
			return cErr
		}
		if rep {
			repeat = true
			got, gErr := q.GetFeedbackSubmission(ctx, rowID)
			if gErr != nil {
				return repeatedRow("feedback", gErr)
			}
			sub = got
			return nil
		}

		count, cErr := q.CountRecentFeedbackByAccount(ctx, &accountID)
		if cErr != nil {
			return failedErr(ctx, "could not check feedback rate limit", cErr)
		}
		if count >= feedbackRateLimit {
			return httpErr(http.StatusTooManyRequests, "too much feedback for now — please try again in a bit")
		}

		got, iErr := q.InsertFeedbackSubmission(ctx, params)
		if iErr != nil {
			return failedErr(ctx, "could not record feedback", iErr)
		}
		sub = got
		return recordAccountMove(ctx, q, accountID, key, sub.ID)
	})
	return sub, repeat, err
}

// CreateResetRequest handles POST /api/reset-requests (logged-out).
//
// Body: {"username": "...", "contact": "...", "body": "..."?, "website": "..."?}
// "website" is a hidden honeypot field real users never see or fill in —
// a non-empty value marks the request as a bot and it's silently discarded,
// responding 200 as if it had succeeded. Otherwise always responds 200 (the
// only 400s are for missing required fields) so the response never reveals
// whether the typed username matches a real account; the owner resolves that
// by hand from the Discord ping.
func CreateResetRequest(s *db.Store, notify FeedbackNotifier) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var reqBody struct {
			Username string `json:"username"`
			Contact  string `json:"contact"`
			Body     string `json:"body"`
			Website  string `json:"website"`
		}
		if err := json.NewDecoder(r.Body).Decode(&reqBody); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		if reqBody.Website != "" {
			respond(w, http.StatusOK, map[string]any{"ok": true})
			return
		}

		username, ok := textField(w, "username", reqBody.Username, maxUsernameLen)
		if !ok {
			return
		}
		if username == "" {
			respondErr(w, http.StatusBadRequest, "username is required")
			return
		}
		contact, ok := textField(w, "contact", reqBody.Contact, maxEmailLen)
		if !ok {
			return
		}
		if contact == "" {
			respondErr(w, http.StatusBadRequest, "contact is required — we can't reach you without it")
			return
		}
		body, ok := textField(w, "body", reqBody.Body, maxNarrativeLen)
		if !ok {
			return
		}

		if _, err := s.Q.InsertFeedbackSubmission(r.Context(), dbgen.InsertFeedbackSubmissionParams{
			Kind:     model.FeedbackKindResetRequest,
			Username: &username,
			Body:     body,
			Contact:  &contact,
		}); err != nil {
			respondInternalErr(w, r, "could not record reset request", err)
			return
		}

		notify(model.FeedbackKindResetRequest, username, "", "", body, contact)

		respond(w, http.StatusOK, map[string]any{"ok": true})
	}
}

// nilIfEmpty returns nil for an empty string, else a pointer to s — for
// optional text columns where "" and NULL should be treated the same.
func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
