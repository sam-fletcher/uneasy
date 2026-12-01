//go:build integration

// handler/dev_seed_parallel_integration_test.go — the Playwright suite runs
// several workers at once, and each seeds a game for the same cast
// (alice, bob, …). Account get-or-create must therefore survive concurrent
// callers: a lookup-then-insert let two of them both miss the lookup, and the
// loser died on the accounts_username_lower unique index.
package handler

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/gametest"
)

const parallelSeedWorkers = 8

func TestDevSeed_SameNamesInParallel(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	names := []string{"alice", "bob", "carol", "dave"}

	// Rounds, because the race is a window: a fresh cast each round means every
	// round starts with all the lookups missing.
	for round := range 5 {
		cast := make([]string, len(names))
		for i, n := range names {
			// Mixed case on odd workers below checks the lower-cased match; the
			// round suffix gives each round accounts nobody has created yet.
			cast[i] = fmt.Sprintf("%s%d", n, round)
		}
		var wg sync.WaitGroup
		errs := make([]error, parallelSeedWorkers)
		start := make(chan struct{})
		for w := range parallelSeedWorkers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, errs[w] = gametest.SeedMainEvent(t.Context(), q, cast)
			}()
		}
		close(start)
		wg.Wait()
		for w, err := range errs {
			require.NoErrorf(t, err, "round %d worker %d", round, w)
		}
		// One account per name, however many seeds asked for it.
		for _, n := range cast {
			var count int
			require.NoError(t, pool.QueryRow(t.Context(),
				`SELECT count(*) FROM accounts WHERE LOWER(username) = LOWER($1)`, n).Scan(&count))
			assert.Equal(t, 1, count, n)
		}
	}
}

func TestDevLogin_SameNewNameInParallel(t *testing.T) {
	pool := openTestDB(t)
	handler := DevLogin(db.NewStore(pool))

	var wg sync.WaitGroup
	codes := make([]int, parallelSeedWorkers)
	start := make(chan struct{})
	for w := range parallelSeedWorkers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			// Alternate case: Alice and alice are one account (LOWER index).
			name := "Newcomer"
			if w%2 == 1 {
				name = "newcomer"
			}
			req := httptest.NewRequest(http.MethodPost, "/api/dev/login?username="+name, nil)
			rec := httptest.NewRecorder()
			handler(rec, req)
			codes[w] = rec.Code
		}()
	}
	close(start)
	wg.Wait()
	for w, code := range codes {
		assert.Equalf(t, http.StatusOK, code, "worker %d", w)
	}
	var count int
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT count(*) FROM accounts WHERE LOWER(username) = 'newcomer'`).Scan(&count))
	assert.Equal(t, 1, count)
}
