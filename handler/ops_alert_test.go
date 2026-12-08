package handler

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// PostOpsAlert posts to whatever webhook is configured. Aim it at a local
// stand-in server, never a real Discord webhook.
//
// Each test posts through postOpsAlert and waits for the channel it returns
// before its server closes. PostOpsAlert's goroutine can dial late: one left
// running past its test hits a closed port, and if the next test's server was
// given that same port (Linux hands out a just-freed one about once in nine
// thousand times) the stale post lands there. That is how this file once
// read "x" from the hung-webhook test in the truncation test.
func TestPostOpsAlert_PostsContentToWebhook(t *testing.T) {
	got := make(chan string, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var p map[string]string
		_ = json.Unmarshal(b, &p)
		got <- p["content"]
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	SetDiscordWebhookURL(srv.URL)
	t.Cleanup(func() { SetDiscordWebhookURL("") })

	done := postOpsAlert("database failing")

	select {
	case msg := <-got:
		assert.Equal(t, "database failing", msg)
	case <-time.After(3 * time.Second):
		t.Fatal("webhook never received the alert")
	}
	waitForAlert(t, done)
}

// A hung Discord must not block the caller: PostOpsAlert returns immediately.
func TestPostOpsAlert_ReturnsImmediatelyWhenWebhookHangs(t *testing.T) {
	release := make(chan struct{})
	var once sync.Once
	releaseHandler := func() { once.Do(func() { close(release) }) }
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
	defer srv.Close()
	// Runs before srv.Close, whichever way the test ends: Close waits for the
	// blocked handler, so a failed assertion that skipped the release would
	// turn into a hang until the binary's timeout instead of a report.
	defer releaseHandler()
	SetDiscordWebhookURL(srv.URL)
	t.Cleanup(func() { SetDiscordWebhookURL("") })

	start := time.Now()
	done := postOpsAlert("x")
	require.Less(t, time.Since(start), 500*time.Millisecond)

	// The post is still in flight while the webhook hangs; once it answers,
	// the goroutine ends. Waiting here, before srv.Close, is what keeps it
	// from outliving this test.
	select {
	case <-done:
		t.Fatal("the post finished while the webhook was still hanging")
	case <-time.After(50 * time.Millisecond):
	}
	releaseHandler()
	waitForAlert(t, done)
}

func TestPostOpsAlert_TruncatesToDiscordLimit(t *testing.T) {
	got := make(chan string, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var p map[string]string
		_ = json.Unmarshal(b, &p)
		got <- p["content"]
	}))
	defer srv.Close()
	SetDiscordWebhookURL(srv.URL)
	t.Cleanup(func() { SetDiscordWebhookURL("") })

	done := postOpsAlert(strings.Repeat("a", 5000))
	select {
	case msg := <-got:
		assert.Len(t, []rune(msg), discordMessageCap)
	case <-time.After(3 * time.Second):
		t.Fatal("no post")
	}
	waitForAlert(t, done)
}

// waitForAlert blocks until an alert's goroutine has finished, so no post
// outlives the test that made it.
func waitForAlert(t *testing.T, done <-chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("the alert's goroutine never finished")
	}
}
