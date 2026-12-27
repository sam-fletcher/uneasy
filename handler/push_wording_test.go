package handler

// push_wording_test.go — what a push says, by ladder step and by how many
// tables it speaks for. Pure: no database. The scene wording is the owner's
// (DECISIONS, "Who the scene waits on"); the rest is unruled copy.

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	hour = time.Hour
	days = 24 * time.Hour
)

func waiting(gameID int64, m pushMove, others ...string) pushTable {
	return pushTable{gameID: gameID, others: others, move: &m}
}

func pingedBy(gameID int64, author string, others ...string) pushTable {
	return pushTable{gameID: gameID, others: others, ping: &pushPing{authors: []string{author}}}
}

func TestPush_OneTableSaysSomethingNewAtEachStep(t *testing.T) {
	cases := []struct {
		count       int
		waited      time.Duration
		title, body string
	}{
		{1, hour + 15*time.Minute, "Uneasy — your move", "Waiting on you for an hour at the table with otto and wren"},
		{2, 10 * hour, "Uneasy — still your move", "Waiting on you for 10 hours at the table with otto and wren"},
		{3, 35 * hour, "Uneasy — still your move", "Waiting on you for a day at the table with otto and wren"},
		{4, 83 * hour, "Uneasy — still your move", "Waiting on you for 3 days at the table with otto and wren"},
		{5, 7*days + 11*hour, "Uneasy — last reminder",
			"Waiting on you for 7 days at the table with otto and wren. This is the last reminder for this move"},
	}
	for _, tc := range cases {
		got := composePush([]pushTable{
			waiting(42, pushMove{waited: tc.waited, count: tc.count, reminded: true}, "otto", "wren"),
		})
		assert.Equal(t,
			pushPayload{Title: tc.title, Body: tc.body, Tag: "game-42", URL: "/table/42"},
			got, "reminder %d", tc.count)
	}
}

func TestPush_LastOneFromTheThirdReminder(t *testing.T) {
	body := func(count int) string {
		return composePush([]pushTable{
			waiting(1, pushMove{waited: 2 * days, count: count, reminded: true, lastOne: true}, "wren"),
		}).Body
	}
	assert.Equal(t, "Waiting on you for 2 days at the table with wren", body(2))
	assert.Equal(t, "Waiting on you for 2 days at the table with wren. You're the last one", body(3))
	assert.Equal(
		t,
		"Waiting on you for 2 days at the table with wren. You're the last one. This is the last reminder for this move",
		body(5),
	)
}

// A player in several games tells them apart by the names: two at most, the
// rest counted. With none (a solo roster) the wait is still worded.
func TestPush_NamesTheTablemates(t *testing.T) {
	body := func(others ...string) string {
		return composePush([]pushTable{
			waiting(1, pushMove{waited: hour, count: 1, reminded: true}, others...),
		}).Body
	}
	assert.Equal(t, "Waiting on you for an hour", body())
	assert.Equal(t, "Waiting on you for an hour at the table with wren", body("wren"))
	assert.Equal(t, "Waiting on you for an hour at the table with otto, wren and 1 other", body("otto", "wren", "bo"))
	assert.Equal(t,
		"Waiting on you for an hour at the table with otto, wren and 2 others",
		body("otto", "wren", "bo", "al"))
}

func TestPush_SeveralTablesAreOnePushThatOpensTheProfile(t *testing.T) {
	got := composePush([]pushTable{
		waiting(1, pushMove{waited: days + hour, count: 2}, "otto", "wren"),
		waiting(2, pushMove{waited: hour, count: 1, reminded: true}, "mae"),
	})

	assert.Equal(t, pushPayload{
		Title: "Uneasy — your move at 2 tables",
		Body:  "Waiting a day with otto and wren · an hour with mae",
		Tag:   "tables",
		URL:   "/profile",
	}, got)
}

func TestPush_SeveralTablesMarkTheirOwnLasts(t *testing.T) {
	got := composePush([]pushTable{
		waiting(1, pushMove{waited: 7 * days, count: 5, reminded: true, lastOne: true}, "otto"),
		waiting(2, pushMove{waited: 2 * days, count: 3, reminded: true, lastOne: true}, "mae"),
		// Already had its last on an earlier push: listed, not announced again.
		waiting(3, pushMove{waited: 9 * days, count: 5}, "ivo"),
		waiting(4, pushMove{waited: 10 * time.Minute, count: 0}),
	})

	assert.Equal(t, "Uneasy — your move at 4 tables", got.Title)
	assert.Equal(t,
		"Waiting 7 days with otto (you're the last one, last reminder for this move)"+
			" · 2 days with mae (you're the last one) · 9 days with ivo · under an hour at a table",
		got.Body)
}

func TestPush_PingsBesideAMove(t *testing.T) {
	move := pushMove{waited: 3 * hour, count: 1, reminded: true}
	sameTable := waiting(1, move, "wren")
	sameTable.ping = &pushPing{authors: []string{"wren"}}

	got := composePush([]pushTable{sameTable})
	assert.Equal(t, "Uneasy — your move", got.Title, "the wait's title wins")
	assert.Equal(t, "Waiting on you for 3 hours at the table with wren · wren mentioned you", got.Body)
	assert.Equal(t, "game-1", got.Tag)

	other := composePush([]pushTable{waiting(1, move, "wren"), pingedBy(2, "mae", "mae", "ivo")})
	assert.Equal(t, "Uneasy — your move", other.Title)
	assert.Equal(t,
		"Waiting on you for 3 hours at the table with wren · mae mentioned you at the table with mae and ivo",
		other.Body)
	assert.Equal(t, "tables", other.Tag, "two tables, though only one is a move")
	assert.Equal(t, "/profile", other.URL)
}

// Every reminder about a scene names it (DECISIONS, "Who the scene waits on").
func TestPush_ASceneWaitNamesItsScene(t *testing.T) {
	alices := &pushMoveScene{owner: "alice"}
	body := func(s *pushMoveScene) string {
		return composePush([]pushTable{
			waiting(1, pushMove{waited: 3 * hour, count: 2, reminded: true, scene: s}, "otto"),
		}).Body
	}
	assert.Equal(t, "Waiting on you for 3 hours in alice's scene at the table with otto", body(alices))
	assert.Equal(t, "Waiting on you for 3 hours in your scene at the table with otto",
		body(&pushMoveScene{owner: "alice", yours: true}))
	assert.Equal(t, "Waiting on you for 3 hours in a scene at the table with otto", body(&pushMoveScene{}))

	several := composePush([]pushTable{
		waiting(1, pushMove{waited: 3 * hour, count: 2, reminded: true, scene: alices}, "otto"),
		waiting(2, pushMove{waited: hour, count: 1}, "mae"),
	})
	assert.Equal(t, "Waiting 3 hours in alice's scene with otto · an hour with mae", several.Body)
}

// The first reminder of a wait that began with the scene keeps the scene's own
// words, when it is the only table.
func TestPush_AWaitThatBeganWithTheScene(t *testing.T) {
	move := pushMove{
		waited: hour, count: 1, reminded: true, scene: &pushMoveScene{owner: "alice"},
		opening: &pushScene{focus: "alice", own: []string{"Ser Ott"}},
	}
	got := composePush([]pushTable{waiting(1, move, "alice", "otto")})
	assert.Equal(t, pushPayload{
		Title: "Uneasy — a scene with you",
		Body:  "alice began a scene with Ser Ott at the table with alice and otto",
		Tag:   "game-1",
		URL:   "/table/1",
	}, got)

	pinged := waiting(1, move, "alice")
	pinged.ping = &pushPing{authors: []string{"alice"}}
	assert.Equal(t,
		"alice began a scene with Ser Ott at the table with alice · alice mentioned you",
		composePush([]pushTable{pinged}).Body)

	several := composePush([]pushTable{waiting(1, move, "alice"), waiting(2, pushMove{waited: hour, count: 1}, "mae")})
	assert.Equal(t, "Uneasy — your move at 2 tables", several.Title, "an ordinary entry")
	assert.Equal(t, "Waiting an hour in alice's scene with alice · an hour with mae", several.Body)
}

// Sent for a ping alone, a push keeps the ping's title: a direct ask isn't your
// move. Waiting moves are still named, after it.
func TestPush_APingLedPushNamesWaitingMovesAfterThePing(t *testing.T) {
	got := composePush([]pushTable{
		waiting(1, pushMove{waited: 3 * hour, count: 1}, "mae"),
		waiting(2, pushMove{waited: 2 * days, count: 3, lastOne: true}, "ivo"),
		pingedBy(3, "otto", "otto"),
	})

	assert.Equal(t, "Uneasy — you were mentioned", got.Title)
	assert.Equal(t,
		"otto mentioned you at the table with otto"+
			" · Your move too: 3 hours with mae; 2 days with ivo (you're the last one)",
		got.Body)
	assert.Equal(t, "tables", got.Tag)

	alone := composePush([]pushTable{pingedBy(3, "otto", "otto")})
	assert.Equal(t, pushPayload{
		Title: "Uneasy — you were mentioned",
		Body:  "otto mentioned you at the table with otto",
		Tag:   "game-3",
		URL:   "/table/3",
	}, alone)
}

func TestPush_PingsFromTwoTables(t *testing.T) {
	got := composePush([]pushTable{pingedBy(1, "otto", "otto"), pingedBy(2, "ivo", "ivo")})

	assert.Equal(t, "Uneasy — you were mentioned", got.Title)
	assert.Equal(t,
		"otto mentioned you at the table with otto · ivo mentioned you at the table with ivo", got.Body)
	assert.Equal(t, "tables", got.Tag)
}

// Service workers, old builds included, read the four strings; a new one also
// reads badge. A worker from before badge ignores it.
func TestPush_PayloadShape(t *testing.T) {
	raw, err := encodePush([]pushTable{waiting(42, pushMove{waited: hour, count: 1, reminded: true}, "wren")}, 3)
	require.NoError(t, err)

	var fields map[string]any
	require.NoError(t, json.Unmarshal(raw, &fields))
	assert.Equal(t, map[string]any{
		"title": "Uneasy — your move",
		"body":  "Waiting on you for an hour at the table with wren",
		"tag":   "game-42",
		"url":   "/table/42",
		"badge": float64(3),
	}, fields)
}

// Nothing waiting is a number too: 0 is what clears the icon.
func TestPush_PayloadCarriesAZeroBadge(t *testing.T) {
	raw, err := encodePush([]pushTable{pingedBy(1, "otto", "otto")}, 0)
	require.NoError(t, err)

	assert.Contains(t, string(raw), `"badge":0`)
}

func TestWaitedFor(t *testing.T) {
	for d, want := range map[time.Duration]string{
		0:                "under an hour",
		59 * time.Minute: "under an hour",
		hour:             "an hour",
		2*hour - 1:       "an hour",
		2 * hour:         "2 hours",
		23*hour + 59:     "23 hours",
		days:             "a day",
		2*days - 1:       "a day",
		2 * days:         "2 days",
		7*days - hour:    "6 days",
	} {
		assert.Equal(t, want, waitedFor(d), d)
	}
}

// The two pushes sent at once leave the app icon alone, so their JSON has no
// badge at all: an older worker, too, reads an absent one as no change.
func TestPush_AtOncePayloads(t *testing.T) {
	for _, tc := range []struct {
		p    pushPayload
		want string
	}{
		{turnedOnPush(), `{"title":"Notifications are on","body":"","tag":"turned-on","url":"/profile"}`},
		{testPush("abc"), `{"title":"Test notification","body":"This device can hear from your tables.",` +
			`"tag":"test","url":"/profile","test_id":"abc"}`},
	} {
		raw, err := json.Marshal(tc.p)
		require.NoError(t, err)
		assert.JSONEq(t, tc.want, string(raw))
	}

	// A reminder with nothing waiting still sends its 0, which clears the icon.
	raw, err := encodePush([]pushTable{pingedBy(1, "otto", "otto")}, 0)
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"badge":0`)
}
