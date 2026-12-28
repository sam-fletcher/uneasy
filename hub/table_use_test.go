package hub

import (
	"fmt"
	"math"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

// usePage is one browser tab's client. The hub is not run: a report touches only
// the manager's map.
func usePage(m *Manager, playerID int64) *Client {
	return testClient(newHub(7, m), playerID)
}

func report(c *Client, secondsAgo int) {
	c.handleCommand(fmt.Appendf(nil, `{"type":"table.used","payload":{"seconds_ago":%d}}`, secondsAgo))
}

func TestTableUsedIsDatedFromTheServersClock(t *testing.T) {
	cases := map[string]struct {
		sent int
		ago  time.Duration
	}{
		"just now":                  {0, 0},
		"a while ago":               {600, 10 * time.Minute},
		"just inside the memory":    {3599, UsedMemory - time.Second},
		"a clock that stepped back": {-600, 0},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				m := NewManager()
				report(usePage(m, 1), tc.sent)
				if got, want := m.LastUsed(1), time.Now().Add(-tc.ago); !got.Equal(want) {
					t.Fatalf("last used %v, want %v", got, want)
				}
			})
		})
	}
}

// An age of an hour or more says nothing. Nor does it spend the client's one
// report a minute.
func TestTableUsedTooOldIsIgnored(t *testing.T) {
	m := NewManager()
	c := usePage(m, 1)
	for _, ago := range []int{3600, 7200, math.MaxInt64} {
		report(c, ago)
		if _, kept := m.lastUsed[1]; kept {
			t.Fatalf("an age of %d seconds was kept", ago)
		}
	}
	report(c, 0)
	if m.LastUsed(1).IsZero() {
		t.Fatal("an ignored report held back the next")
	}
}

// A frame with no age, or a broken one, must never read as "used now".
func TestTableUsedWithoutAnAgeIsIgnored(t *testing.T) {
	m := NewManager()
	c := usePage(m, 1)
	for _, frame := range []string{
		`{"type":"table.used"}`,
		`{"type":"table.used","payload":{}}`,
		`{"type":"table.used","payload":{"seconds_ago":null}}`,
		`{"type":"table.used","payload":{"seconds_ago":"0"}}`,
		`{"type":"something.newer","payload":{"seconds_ago":0}}`,
	} {
		c.handleCommand([]byte(frame))
		if got := m.LastUsed(1); !got.IsZero() {
			t.Fatalf("%s: recorded %v", frame, got)
		}
	}
}

func TestTableUsedIsTakenFromOneClientOnceAMinute(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		c := usePage(m, 1)
		report(c, 600)
		first := m.LastUsed(1)

		time.Sleep(usedMinGap - time.Second)
		report(c, 0)
		if got := m.LastUsed(1); !got.Equal(first) {
			t.Fatalf("a report %v after the last was taken", usedMinGap-time.Second)
		}

		time.Sleep(time.Second)
		report(c, 0)
		if got := m.LastUsed(1); !got.Equal(time.Now()) {
			t.Fatalf("a report a minute on was not taken: %v", got)
		}
	})
}

// Two tabs or devices on one seat: the newest use wins, whichever reports last.
func TestTableUsedKeepsTheNewestAcrossClients(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		report(usePage(m, 1), 0)
		now := time.Now()
		report(usePage(m, 1), 1800)
		if got := m.LastUsed(1); !got.Equal(now) {
			t.Fatalf("an older report replaced a newer one: %v", got)
		}
		if got := m.LastUsed(2); !got.IsZero() {
			t.Fatalf("another seat was recorded: %v", got)
		}
	})
}

// A use is kept past the hour it counts for, so that a check still finds one
// reported late, and then dropped.
func TestTableUsedIsDroppedAfterItIsKept(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		report(usePage(m, 1), 3599)
		time.Sleep(usedKept - UsedMemory)
		report(usePage(m, 2), 0)
		if _, ok := m.Uses()[1]; !ok {
			t.Fatal("a use reported late was dropped before a check could see it")
		}
		time.Sleep(2 * time.Second)
		report(usePage(m, 3), 0)
		if _, ok := m.lastUsed[1]; ok {
			t.Fatal("an entry past usedKept was kept")
		}
		if len(m.lastUsed) != 2 {
			t.Fatalf("kept %d entries, want two", len(m.lastUsed))
		}
	})
}

// Uses hands out a copy, so that a caller can't write into the memory.
func TestTableUsesAreTheCallersOwn(t *testing.T) {
	m := NewManager()
	report(usePage(m, 1), 0)
	delete(m.Uses(), 1)
	if m.LastUsed(1).IsZero() {
		t.Fatal("deleting from Uses() forgot the use")
	}
}

// It outlives the socket that reported it: the hub dies with its last client,
// and the manager keeps what was said.
func TestTableUsedOutlivesTheHub(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		report(c, 0)
		stop(h, c)
		if m.LastUsed(1).IsZero() {
			t.Fatal("forgotten when the tab closed")
		}
	})
}

// Hub goroutines write while the tick reads; `make test-race` runs this with -race.
func TestTableUsedIsSafeToShare(t *testing.T) {
	m := NewManager()
	var wg sync.WaitGroup
	for player := range int64(8) {
		wg.Go(func() {
			c := usePage(m, player)
			report(c, 0)
		})
		wg.Go(func() {
			m.LastUsed(player)
			m.IsAccountOnline(player)
		})
	}
	wg.Wait()
}
