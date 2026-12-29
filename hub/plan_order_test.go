package hub

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
)

// Two requests read one plan in one order and may send in the other. Only the holder of the latest ticket
// sends its copy; the other sends the bare id, and still sends when the later one never does.
func TestSendPlanCarriesOnlyTheLatestCopy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()
		frames(c)

		ctx := context.Background()
		older, newer := m.PlanTicket(5), m.PlanTicket(5)
		other := m.PlanTicket(6)
		m.SendPlan(ctx, 7, 5, older, "older", "copy", "bare")
		m.SendPlan(ctx, 7, 6, other, "other", "copy", "bare")
		m.SendPlan(ctx, 7, 5, newer, "newer", "copy", "bare")
		synctest.Wait()
		got := frames(c)
		want := []string{`"older","payload":"bare"`, `"other","payload":"copy"`, `"newer","payload":"copy"`}
		if len(got) != len(want) {
			t.Fatalf("want %d frames: %v", len(want), got)
		}
		for i := range want {
			if !strings.Contains(got[i], want[i]) {
				t.Errorf("frame %d: want %s in %s", i, want[i], got[i])
			}
		}
	})
}
