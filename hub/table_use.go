// table_use.go — when each player last used their table, as their page reports
// it (model.CmdTableUsed). The notification tick skips a reminder or a ping for
// a table used in the last hour (owner, 2026-12-12), and each check ends the
// day's wait after a pushed ping for a table used since (2026-12-27).
//
// It is memory only. Nothing here may touch the database: the report rides the
// open socket so that it costs no wake-up. A deploy wipes it, and the tick then
// falls back on players.last_active_at.
package hub

import (
	"encoding/json"
	"maps"
	"time"

	"uneasy/model"
)

// UsedMemory is how long a use counts against a reminder: the notification tick
// skips a table used within it (handler's tableUseWindow is this), and the page
// reports nothing older (USE_MEMORY_MS in lib/table/tableUse.ts).
const UsedMemory = time.Hour

// usedKept is how long a use is held in memory, longer than it counts so that
// one reported when nearly an hour old is still there for the next check (Uses).
const usedKept = 2 * UsedMemory

const (
	// usedMinGap is the least time between two reports taken from one client.
	// The page sends one at most every five minutes (USE_REPORT_GAP_MS in
	// lib/table/tableUse.ts); the page knows this gap too (SERVER_MIN_GAP_MS).
	usedMinGap = time.Minute
)

// LastUsed is when playerID last used their table, or the zero time when nothing
// is remembered. A player is one seat at one table. It outlives the socket that
// reported it, and may be older than UsedMemory.
func (m *Manager) LastUsed(playerID int64) time.Time {
	if m.hold != nil {
		return m.hold.real.LastUsed(playerID)
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.lastUsed[playerID]
}

// Uses is when each seat last used its table, as far as is remembered. The map
// is the caller's own.
func (m *Manager) Uses() map[int64]time.Time {
	if m.hold != nil {
		return m.hold.real.Uses()
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return maps.Clone(m.lastUsed)
}

// noteUsed remembers that playerID used their table at `used`, keeping the newest
// of what it is told: two tabs or two devices on one seat report separately.
// Entries too old to matter are dropped here, the only place the map grows.
func (m *Manager) noteUsed(playerID int64, used time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if used.After(m.lastUsed[playerID]) {
		m.lastUsed[playerID] = used
	}
	cutoff := time.Now().Add(-usedKept)
	for id, at := range m.lastUsed {
		if at.Before(cutoff) {
			delete(m.lastUsed, id)
		}
	}
}

// handleTableUsed takes one model.CmdTableUsed frame. The page says how long ago
// the use was, never when, so its clock is not trusted. A frame with no age is
// ignored, as it must never read as "used now", and so is one too old to matter.
// A negative age is a page's clock stepping back, and reads as just now.
func (c *Client) handleTableUsed(data []byte) {
	var msg struct {
		Payload model.TableUsedPayload `json:"payload"`
	}
	if err := json.Unmarshal(data, &msg); err != nil || msg.Payload.SecondsAgo == nil {
		return
	}
	// Compared in seconds: a huge age would overflow a Duration.
	ago := max(*msg.Payload.SecondsAgo, 0)
	if ago >= int64(UsedMemory/time.Second) {
		return
	}
	now := time.Now()
	if now.Sub(c.usedTakenAt) < usedMinGap {
		return
	}
	c.usedTakenAt = now
	c.hub.manager.noteUsed(c.player.ID, now.Add(-time.Duration(ago)*time.Second))
}
