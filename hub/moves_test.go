package hub

import (
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func TestMovesKeepsTheNewestAndForgetsTheOld(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		first := time.Now()
		m.NoteMoved(1, first)
		m.NoteMoved(1, first.Add(-time.Minute))
		if got := m.Moves()[1]; !got.Equal(first) {
			t.Fatalf("an older move replaced a newer one: %v", got)
		}
		time.Sleep(MovedMemory + time.Second)
		m.NoteMoved(2, time.Now())
		if moves := m.Moves(); len(moves) != 1 {
			t.Fatalf("a move past MovedMemory was kept: %v", moves)
		}
	})
}

// Moves arrive from request goroutines while the tick reads them (-race).
func TestMovesIsSafeToShare(t *testing.T) {
	m := NewManager()
	var wg sync.WaitGroup
	for i := range int64(8) {
		wg.Go(func() {
			m.NoteMoved(i, time.Now())
			for range m.Moves() {
			}
		})
	}
	wg.Wait()
}
