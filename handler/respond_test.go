package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A driver's error names the database, its user and its host. It must reach the log
// and never the response (server_error_guard_test.go holds the source to this; these
// tests hold the helpers' own behaviour).
var errDriver = errors.New(`failed to connect to host=db.internal user=uneasy database=uneasy: dial error`)

// requestLoggingTo is a request whose logger writes to buf.
func requestLoggingTo(buf *bytes.Buffer) *http.Request {
	logger := slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	r := httptest.NewRequest(http.MethodGet, "/api/x", nil)
	return r.WithContext(context.WithValue(r.Context(), loggerKey{}, logger))
}

func errorBody(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body map[string]string
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	return body["error"]
}

func TestRespondInternalErrAnswersWithItsWordsAlone(t *testing.T) {
	var logs bytes.Buffer
	rec := httptest.NewRecorder()
	respondInternalErr(rec, requestLoggingTo(&logs), "could not create plan", errDriver)

	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Equal(t, "could not create plan", errorBody(t, rec))
	assert.NotContains(t, rec.Body.String(), "db.internal")
	assert.Contains(t, logs.String(), "level=ERROR")
	assert.Contains(t, logs.String(), "db.internal", "the cause is in the log")
}

func TestRespondHTTPErrAnswersAPlainErrorWithTheServerWords(t *testing.T) {
	var logs bytes.Buffer
	rec := httptest.NewRecorder()
	// The wrapped shape of most closures: "could not x: <driver error>".
	respondHTTPErr(rec, requestLoggingTo(&logs), fmt.Errorf("could not save the thing: %w", errDriver))

	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Equal(t, serverFailedMsg, errorBody(t, rec))
	assert.Contains(t, logs.String(), "level=ERROR")
	assert.Contains(t, logs.String(), "db.internal")
}

func TestRespondHTTPErrKeepsAnHTTPErrorsStatusAndWords(t *testing.T) {
	var logs bytes.Buffer
	rec := httptest.NewRecorder()
	respondHTTPErr(
		rec,
		requestLoggingTo(&logs),
		fmt.Errorf("wrapped: %w", httpErr(http.StatusConflict, "table is full")),
	)

	assert.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, "table is full", errorBody(t, rec))
	assert.Empty(t, logs.String(), "a refusal is not a failure")
}

func TestFailedStatusAndFailedErrLogTheCauseAndCarryTheWordsAlone(t *testing.T) {
	var logs bytes.Buffer
	ctx := requestLoggingTo(&logs).Context()

	assert.Equal(t, http.StatusInternalServerError, failedStatus(ctx, "could not load war", errDriver))

	err := failedErr(ctx, "could not save duel type", errDriver)
	he, ok := errors.AsType[*httpError](err)
	require.True(t, ok)
	assert.Equal(t, http.StatusInternalServerError, he.Status)
	assert.Equal(t, "could not save duel type", err.Error(), "a caller that writes err.Error() leaks nothing")

	assert.Equal(t, 2, strings.Count(logs.String(), "db.internal"))
}

func TestACancelledRequestsFailureIsLoggedBelowError(t *testing.T) {
	var logs bytes.Buffer
	rec := httptest.NewRecorder()
	respondHTTPErr(rec, requestLoggingTo(&logs), fmt.Errorf("query: %w", context.Canceled))

	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Contains(t, logs.String(), "level=DEBUG")
	assert.NotContains(t, logs.String(), "level=ERROR")
}
