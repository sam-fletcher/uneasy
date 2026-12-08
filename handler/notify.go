package handler

// notify.go — Discord webhook notifier for feedback_submissions rows
// (adr/FEEDBACK_AND_RESET_PLAN.md, decision 3). Callers fire this after their
// DB commit and it returns at once, the post running in its own goroutine: a
// failed or slow webhook must never add latency to the caller's response or
// affect the row already committed — the DB row is the durable record, this is
// best-effort notification only.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"uneasy/model"
)

// discordWebhookURL is set once at startup by SetDiscordWebhookURL, mirroring
// the secureCookies pattern in config.go. Left empty in dev (and any deploy
// that hasn't set DISCORD_WEBHOOK_URL yet) — NotifyDiscord falls back to a
// structured stdout log line instead of posting. What that line may contain
// depends on feedbackLogBodies, below.
var discordWebhookURL string

// feedbackLogBodies reports whether the no-webhook fallback may write the whole
// message — body and contact included — to the server log. Set once at startup
// from UNEASY_DEV=1, so only a dev stack does: there the log is the only place
// a developer sees a submission, and nobody else reads it. Anywhere else (a
// production deploy that has lost DISCORD_WEBHOOK_URL) the log is a retained,
// shared stream, and a feedback body may quote a secret or carry a contact
// address; the row in feedback_submissions is the record, so the log just says
// that one arrived.
var feedbackLogBodies bool

// SetFeedbackLogBodies configures feedbackLogBodies. Call once from main.go
// before serving requests.
func SetFeedbackLogBodies(on bool) {
	feedbackLogBodies = on
}

// SetDiscordWebhookURL configures discordWebhookURL. Call once from main.go
// before serving requests.
func SetDiscordWebhookURL(url string) {
	discordWebhookURL = url
}

// discordMessageCap is Discord's hard limit on a webhook's "content" field —
// longer payloads are rejected outright, so truncate rather than risk losing
// the notification entirely. The full, untruncated text always lives in the
// feedback_submissions row.
const discordMessageCap = 2000

// discordPostTimeout bounds the webhook POST. No retries: by the time this
// runs the row is already committed, so a failed ping loses nothing.
const discordPostTimeout = 5 * time.Second

// FeedbackNotifier is how the feedback handlers announce a just-committed
// feedback_submissions row. An implementation returns at once, never after the
// post: a slow or failing webhook must not add latency to the response. The
// handlers take it as an argument so a test can hand them one that remembers
// each post's done channel and wait for it before the test's server closes.
// main passes NotifyDiscord.
type FeedbackNotifier func(kind model.FeedbackKind, username, gameLabel, route, body, contact string)

// NotifyDiscord is the production FeedbackNotifier: it starts a best-effort
// post for a just-committed feedback_submissions row and returns at once.
// Nothing waits for the post, so it never delays the caller.
//
// username is the account's username for kind=feedback, or the as-typed
// username for kind=reset_request. gameLabel, route, and contact may be
// empty (no game context / no route / no reply channel given).
func NotifyDiscord(kind model.FeedbackKind, username, gameLabel, route, body, contact string) {
	notifyDiscord(kind, username, gameLabel, route, body, contact)
}

// notifyDiscord is NotifyDiscord's body. It reads discordWebhookURL here, on
// the caller's goroutine, and hands the copy to the goroutine it starts:
// reading the package variable inside the goroutine raced with a test that
// resets it (and could make a post that was meant for a webhook log instead).
// The returned channel closes when the post has finished, so a test can wait
// for the goroutine to end: one left running past its test dials a server the
// test has already closed, and can land on the next test's server if the
// system hands that the same port. Production callers never read it.
func notifyDiscord(kind model.FeedbackKind, username, gameLabel, route, body, contact string) <-chan struct{} {
	url := discordWebhookURL
	logBodies := feedbackLogBodies
	msg := formatDiscordMessage(kind, username, gameLabel, route, body, contact)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ctx, cancel := context.WithTimeout(context.Background(), discordPostTimeout)
		defer cancel()
		logger := slog.Default()

		if url == "" {
			if logBodies {
				logger.InfoContext(ctx, "feedback submission (DISCORD_WEBHOOK_URL unset)", "kind", kind, "message", msg)
			} else {
				logger.InfoContext(
					ctx,
					"feedback submission (DISCORD_WEBHOOK_URL unset; body and contact not logged — "+
						"read the feedback_submissions row)",
					"kind",
					kind,
					"username",
					username,
					"game",
					gameLabel,
					"route",
					route,
				)
			}
			return
		}

		sendDiscordContent(ctx, url, msg)
	}()
	return done
}

// PostOpsAlert sends a server-health message (the database-failing and
// backup-overdue alerts, package ops) to the same Discord webhook. It returns
// at once: the post runs in its own goroutine under discordPostTimeout, so a
// slow or unreachable Discord can never hold up the request or ticker that
// raised the alert. With no webhook configured (dev) the message is logged.
func PostOpsAlert(msg string) {
	postOpsAlert(msg)
}

// postOpsAlert is PostOpsAlert's body. The returned channel closes when the
// post has finished, so a test can wait for the goroutine to end: one left
// running past its test dials a server the test has already closed, and can
// land on the next test's server if the system hands that the same port.
// Production callers never read it.
func postOpsAlert(msg string) <-chan struct{} {
	msg = truncateRunes(msg, discordMessageCap)
	url := discordWebhookURL
	done := make(chan struct{})
	go func() {
		defer close(done)
		ctx, cancel := context.WithTimeout(context.Background(), discordPostTimeout)
		defer cancel()
		if url == "" {
			slog.Default().WarnContext(ctx, "ops alert (DISCORD_WEBHOOK_URL unset)", "message", msg)
			return
		}
		sendDiscordContent(ctx, url, msg)
	}()
	return done
}

// sendDiscordContent POSTs one message to a webhook URL. Best effort: failures
// are logged, never returned, and nothing is retried.
func sendDiscordContent(ctx context.Context, url, content string) {
	logger := slog.Default()
	payload, err := json.Marshal(map[string]string{"content": content})
	if err != nil {
		logger.ErrorContext(ctx, "discord notify: encode payload", "err", err)
		return
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		logger.ErrorContext(ctx, "discord notify: build request", "err", err)
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		logger.WarnContext(ctx, "discord notify: post failed", "err", err)
		return
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 {
		logger.WarnContext(ctx, "discord notify: non-2xx response", "status", resp.StatusCode)
	}
}

// formatDiscordMessage builds the webhook content, truncated to
// discordMessageCap runes. Split out from NotifyDiscord so tests can assert
// on the formatting/truncation without a network round trip.
func formatDiscordMessage(kind model.FeedbackKind, username, gameLabel, route, body, contact string) string {
	header := fmt.Sprintf("**%s** from %s", kind, username)
	if gameLabel != "" {
		header += " (" + gameLabel + ")"
	}
	if route != "" {
		header += " @ " + route
	}
	msg := header + "\n" + body
	if contact != "" {
		msg += "\ncontact: " + contact
	}
	return truncateRunes(msg, discordMessageCap)
}

// truncateRunes shortens s to at most maxLen runes, appending an ellipsis in
// place of the last rune when truncated. Rune-based (not byte-based) so a
// multi-byte character is never split.
func truncateRunes(s string, maxLen int) string {
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen-1]) + "…"
}
