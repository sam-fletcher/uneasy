package hub

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
)

// Two requests read in one order and may send in the other: the older answer is dropped.
func TestSendRowStateDropsAnOlderAnswer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()
		frames(c)

		ctx := context.Background()
		older, newer := m.RowStateTicket(7), m.RowStateTicket(7)
		m.SendRowState(ctx, 7, newer, "newer", nil)
		m.SendRowState(ctx, 7, older, "older", nil)
		synctest.Wait()
		if got := frames(c); len(got) != 1 || !strings.Contains(got[0], "newer") {
			t.Fatalf("want only the newer answer: %v", got)
		}
	})
}

func TestRowStateTicketOnAHeldNilManager(t *testing.T) {
	var m *Manager
	held := m.Hold().Manager()
	held.SendRowState(context.Background(), 7, held.RowStateTicket(7), "x", nil)
}
