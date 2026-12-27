package hub

// When each seat last made a move, for the notification tick: a reminder wait
// first seen before its player's last move is over, however it looks (handler's
// ClearMovedWaits). Memory only, as table use is, because storing it would cost
// a statement on every move.

import (
	"maps"
	"time"
)

// MovedMemory is how long a move is remembered. The tick needs it only until it
// next runs, half an hour away at most, so a day rides out many ticks that run
// late, fail or never run. Losing one costs no more than the old wait's ladder
// carrying on.
const MovedMemory = 24 * time.Hour

// NoteMoved remembers that playerID (one seat at one table) made a move at at,
// keeping the newest of what it is told. Entries too old to matter are dropped
// here, the only place the map grows.
func (m *Manager) NoteMoved(playerID int64, at time.Time) {
	if m.hold != nil {
		m.hold.real.NoteMoved(playerID, at)
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if at.After(m.lastMoved[playerID]) {
		m.lastMoved[playerID] = at
	}
	cutoff := time.Now().Add(-MovedMemory)
	for id, moved := range m.lastMoved {
		if moved.Before(cutoff) {
			delete(m.lastMoved, id)
		}
	}
}

// Moves is when each seat last made a move, as far as is remembered. The map is
// the caller's own.
func (m *Manager) Moves() map[int64]time.Time {
	if m.hold != nil {
		return m.hold.real.Moves()
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return maps.Clone(m.lastMoved)
}
