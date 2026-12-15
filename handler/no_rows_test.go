package handler

// "No such row" is pgx.ErrNoRows, recognised by what it is and not by the words
// in its text. A read that failed with some other error is a failure, whatever
// that error happens to say, so isNoRows and loadActiveScene must not read it as
// an empty answer. No database needed: the reads fail from a stand-in.

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// answersWith is a database whose every single-row read fails with err.
type answersWith struct{ err error }

type failedRowOf struct{ err error }

func (r failedRowOf) Scan(...any) error { return r.err }

func (a answersWith) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, a.err
}

func (a answersWith) Query(context.Context, string, ...any) (pgx.Rows, error) { return nil, a.err }

func (a answersWith) QueryRow(context.Context, string, ...any) pgx.Row { return failedRowOf(a) }

func TestIsNoRowsMeansPgxNoRows(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"pgx's", pgx.ErrNoRows, true},
		{"wrapped", fmt.Errorf("load asset 4: %w", pgx.ErrNoRows), true},
		{"nil", nil, false},
		{"another error", errors.New("connection reset"), false},
		// The words, which the check used to look for in the text.
		{"another error that says it", errors.New("no rows could be read: the pool is closed"), false},
		// Its text, joined to a message by hand, is not the error itself.
		{"its text in a new error", errors.New("load asset: " + pgx.ErrNoRows.Error()), false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, isNoRows(c.err))
		})
	}
}

func TestLoadActiveSceneTellsNoSceneFromAFailedRead(t *testing.T) {
	ctx := t.Context()

	scene, err := loadActiveScene(ctx, dbgen.New(answersWith{pgx.ErrNoRows}), 1)
	require.NoError(t, err)
	assert.Nil(t, scene, "no active scene is not an error")

	scene, err = loadActiveScene(ctx, dbgen.New(answersWith{fmt.Errorf("get scene: %w", pgx.ErrNoRows)}), 1)
	require.NoError(t, err)
	assert.Nil(t, scene)

	failure := errors.New("no rows could be read: the pool is closed")
	scene, err = loadActiveScene(ctx, dbgen.New(answersWith{failure}), 1)
	require.ErrorIs(t, err, failure, "a failed read is not \"no active scene\", whatever its text says")
	assert.Nil(t, scene)
}
