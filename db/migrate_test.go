package db

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// The pgx/v5 migrate adapter only registers pgx5://. Production's
// DATABASE_URL is postgresql://…?sslmode=require; dev, CI and the tests use
// postgres://. Both must reach the adapter with everything after the scheme
// untouched (the adapter turns pgx5 back into postgres before connecting).
func TestMigrateURL(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"postgres", "postgres://uneasy:uneasy@localhost:5432/uneasy?sslmode=disable",
			"pgx5://uneasy:uneasy@localhost:5432/uneasy?sslmode=disable"},
		{
			"postgresql with query",
			"postgresql://user:p%40ss%2Fw@ep-x.neon.tech/neondb?sslmode=require&channel_binding=require",
			"pgx5://user:p%40ss%2Fw@ep-x.neon.tech/neondb?sslmode=require&channel_binding=require",
		},
		{"no query", "postgres://u:p@h/d", "pgx5://u:p@h/d"},
		{"already pgx5", "pgx5://u:p@h/d?sslmode=disable", "pgx5://u:p@h/d?sslmode=disable"},
		{"scheme only once", "postgres://u:p@h/d?x=postgres://", "pgx5://u:p@h/d?x=postgres://"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := migrateURL(c.in)
			require.NoError(t, err)
			require.Equal(t, c.want, got)
		})
	}
}

// A bad URL must not echo itself: it holds the password.
func TestMigrateURLErrorsNeverEchoTheURL(t *testing.T) {
	for _, in := range []string{
		"mysql://user:hunter2@h/d",
		"user=u password=hunter2 host=h dbname=d",
		// A key=value DSN with a later "://": the text before it is not a scheme.
		"user=u password=hunter2 host=h dbname=d options=x://y",
		"hunter2@host/db?next=http://x",
	} {
		_, err := migrateURL(in)
		require.Error(t, err)
		require.NotContains(t, err.Error(), "hunter2", err.Error())
	}
}
