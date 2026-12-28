package handler

// push_wording.go — what a push says. One push goes to an account per tick and
// speaks for every table it has something to say about (owner, 2026-12-12).
// The two sent at once, which are about no table, are at the foot
// (push_at_once.go sends them). Everything here is pure: the senders gather the
// facts.
//
// A push never quotes chat or game text: a ping names who spoke, a scene who
// began it and which peers, and a wait only how long and who is at the table.
// Tables are told apart by the other players' names, never the join code.

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// The titles. A title says how far up the ladder a single table's wait is.
const (
	pushTitle      = "Uneasy — your move"
	stillPushTitle = "Uneasy — still your move"
	lastPushTitle  = "Uneasy — last reminder"

	// mentionTitle is the title of a push that is only about pings. A ping never
	// quotes the message (owner, 2026-12-05).
	mentionTitle = "Uneasy — you were mentioned"

	// backOnTitle is the title of a push that carries the first reminder since a
	// mute ran out (owner, 2026-12-25: DECISIONS "Quieter reminders"). It wins
	// over every other title, to explain a buzz after silence.
	backOnTitle = "Uneasy — reminders are back on"

	// sceneTitle is the title of the first reminder of a wait that began with a
	// scene, when it is the only table. Its words are the owner's (DECISIONS,
	// "Who the scene waits on").
	sceneTitle = "Uneasy — a scene with you"
)

// profileURL opens the Profile, which lists the tables: where a push about no one
// table goes.
const profileURL = "/profile"

// lastOneFromStep is the first reminder that says "you're the last one" (owner,
// 2026-12-12).
const lastOneFromStep = 3

// pushPayload is the JSON body of every push message this server sends. The
// service worker reads title/body directly into showNotification, tag so a
// repeat ping replaces rather than stacks, url as the deep link for
// notificationclick, and badge as the number on the installed app's icon. A
// worker from an older build ignores badge and test_id; a payload without a
// badge leaves the icon as it was.
type pushPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag"`
	URL   string `json:"url"`
	// Badge is in every reminder and ping, 0 included: 0 clears the icon. The two
	// pushes sent at once leave it out, so that they leave the icon alone.
	Badge *int `json:"badge,omitempty"`
	// TestID is a test notification's own id, made by the page that asked for it:
	// the service worker hands it back to the open pages once it has shown the push.
	TestID string `json:"test_id,omitempty"`
}

// pushTable is what one push has to say about one table: a move the game is
// waiting on, pings, or both.
type pushTable struct {
	gameID int64
	// others are the display names of everyone at the table but the recipient.
	others []string
	move   *pushMove
	ping   *pushPing
}

// pushMove is the recipient's unanswered wait at a table.
type pushMove struct {
	waited time.Duration
	// count is how many reminders have counted, this push's included.
	count int
	// reminded: this push is the wait's next reminder. A listed wait that isn't
	// due, or has had its last, is not.
	reminded bool
	// lastOne: others owed this step too and have acted.
	lastOne bool
	// backOn: this reminder is the first since the player's mute ran out.
	backOn bool
	// scene is set when the wait is a turn scene: every reminder about one names it.
	scene *pushMoveScene
	// opening is set on the first reminder of a wait that began with the scene.
	opening *pushScene
}

// pushMoveScene names a scene wait's scene: whose it is, and whether that is the
// recipient.
type pushMoveScene struct {
	owner string
	yours bool
}

// in is " in alice's scene", " in your scene", or "" for a wait that isn't one.
func (s *pushMoveScene) in() string {
	switch {
	case s == nil:
		return ""
	case s.yours:
		return " in your scene"
	case s.owner == "":
		return " in a scene"
	default:
		return " in " + s.owner + "'s scene"
	}
}

func (m pushMove) saysLastOne() bool { return m.lastOne && m.count >= lastOneFromStep }

func (m pushMove) isLastReminder() bool { return m.reminded && m.count >= reminderSteps }

// pushPing is the pings a push carries for a table.
type pushPing struct {
	// authors are the pinging players, never a peer's name, in order of first
	// mention.
	authors []string
}

// pushScene names a scene's start, for the first reminder of a wait that began
// with it: who began it, which of its peers the
// recipient plays (own) and which nobody does yet (free).
type pushScene struct {
	focus     string
	own, free []string
}

// composePush words one push for one account. tables is every table it has
// something to say about, longest wait first, and is never empty.
//
// A push that is a reminder leads with the move. One sent only for a ping leads
// with the ping and keeps its title, naming the waiting moves after it.
//
// One table keeps that table's tag and link, so it replaces the last push about
// it. Several share a tag and open the profile, which lists the tables.
func composePush(tables []pushTable) pushPayload {
	var moves, pings []pushTable
	reminding, backOn := false, false
	for _, t := range tables {
		if t.move != nil {
			moves = append(moves, t)
			reminding = reminding || t.move.reminded
			backOn = backOn || t.move.backOn
		}
		if t.ping != nil {
			pings = append(pings, t)
		}
	}

	var title, body string
	switch {
	// The ordinary body, under a title of its own, however many tables.
	case backOn:
		title = backOnTitle
		_, body = reminderTitleAndBody(moves, pings)
	// One push over several tables gives the scene's table an ordinary entry.
	case len(tables) == 1 && reminding && moves[0].move.opening != nil:
		s := moves[0].move.opening
		title, body = sceneTitle, sceneBody(moves[0].others, s.focus, s.own, s.free)
		if tables[0].ping != nil {
			body += mentionSuffix(tables[0].ping.authors)
		}
	case reminding:
		title, body = reminderTitleAndBody(moves, pings)
	default:
		title, body = pingLedTitleAndBody(moves, pings)
	}

	p := pushPayload{Title: title, Body: body, Tag: "tables", URL: profileURL}
	if len(tables) == 1 {
		p.Tag = fmt.Sprintf("game-%d", tables[0].gameID)
		p.URL = fmt.Sprintf("/table/%d", tables[0].gameID)
	}
	return p
}

// encodePush is composePush as it goes on the wire, with the number for the app
// icon (accountWaits.badge), which the listed tables alone can't give: a muted
// table counts but isn't listed.
func encodePush(tables []pushTable, badge int) ([]byte, error) {
	p := composePush(tables)
	p.Badge = &badge
	return json.Marshal(p)
}

// reminderTitleAndBody words a push that is a reminder. With one waiting table
// the body is a sentence, and pings at that table are short suffixes to it; with
// several it is a list of tables.
func reminderTitleAndBody(moves, pings []pushTable) (title, body string) {
	var parts []string
	if len(moves) == 1 {
		only := moves[0]
		title = reminderTitle(only.move.count)
		body = moveSentence(only)
		if only.ping != nil {
			body += mentionSuffix(only.ping.authors)
		}
		for _, t := range pings {
			if t.gameID != only.gameID {
				parts = append(parts, mentionBody(t.others, t.ping.authors))
			}
		}
	} else {
		title = fmt.Sprintf("Uneasy — your move at %d tables", len(moves))
		entries := make([]string, 0, len(moves))
		for _, t := range moves {
			entries = append(entries, moveEntry(t))
		}
		body = "Waiting " + strings.Join(entries, " · ")
		for _, t := range pings {
			parts = append(parts, mentionBody(t.others, t.ping.authors))
		}
	}
	var bodySb159 strings.Builder
	for _, p := range parts {
		bodySb159.WriteString(" · " + p)
	}
	body += bodySb159.String()
	return title, body
}

func reminderTitle(count int) string {
	switch {
	case count >= reminderSteps:
		return lastPushTitle
	case count > 1:
		return stillPushTitle
	default:
		return pushTitle
	}
}

// moveSentence words the only waiting table of a reminder:
//
//	"Waiting on you for an hour at the table with otto and wren"
//	"Waiting on you for 3 days at the table with wren. You're the last one"
func moveSentence(t pushTable) string {
	body := "Waiting on you for " + waitedFor(t.move.waited) + t.move.scene.in() + atTheTableWith(t.others)
	if t.move.saysLastOne() {
		body += ". You're the last one"
	}
	if t.move.isLastReminder() {
		body += ". This is the last reminder for this move"
	}
	return body
}

// moveEntry words one table of several: "a day with otto and wren (you're the
// last one)".
func moveEntry(t pushTable) string {
	with := " at a table" // no names to tell it by
	if len(t.others) > 0 {
		with = " with " + joinNames(t.others)
	}
	var notes []string
	if t.move.saysLastOne() {
		notes = append(notes, "you're the last one")
	}
	if t.move.isLastReminder() {
		notes = append(notes, "last reminder for this move")
	}
	entry := waitedFor(t.move.waited) + t.move.scene.in() + with
	if len(notes) > 0 {
		entry += " (" + strings.Join(notes, ", ") + ")"
	}
	return entry
}

// pingLedTitleAndBody words a push sent for a ping: each pinged table, then any
// moves waiting.
//
//	"otto mentioned you at the table with wren · Your move too: 3 hours with mae"
func pingLedTitleAndBody(moves, pings []pushTable) (title, body string) {
	title = mentionTitle
	parts := make([]string, 0, len(pings)+1)
	for _, t := range pings {
		parts = append(parts, mentionBody(t.others, t.ping.authors))
	}
	if len(moves) > 0 {
		entries := make([]string, 0, len(moves))
		for _, t := range moves {
			entries = append(entries, moveEntry(t))
		}
		parts = append(parts, "Your move too: "+strings.Join(entries, "; "))
	}
	return title, strings.Join(parts, " · ")
}

// waitedFor words how long a wait has run, rounded down.
func waitedFor(d time.Duration) string {
	const day = 24 * time.Hour
	switch hours := int(d / time.Hour); {
	case d < time.Hour:
		return "under an hour"
	case hours == 1:
		return "an hour"
	case d < day:
		return fmt.Sprintf("%d hours", hours)
	case d < 2*day:
		return "a day"
	default:
		return fmt.Sprintf("%d days", int(d/day))
	}
}

// atTheTableWith is the tail that tells one table from another, or "" when there
// are no names (a solo roster, or a failed roster read).
func atTheTableWith(others []string) string {
	if len(others) == 0 {
		return ""
	}
	return " at the table with " + joinNames(others)
}

// joinNames words a list of names the way every push does: two at most, the
// rest counted ("wren", "otto and wren", "otto, wren and 2 others").
func joinNames(names []string) string {
	switch {
	case len(names) == 0:
		return ""
	case len(names) <= 2:
		return strings.Join(names, " and ")
	default:
		rest := len(names) - 2
		noun := "others"
		if rest == 1 {
			noun = "other"
		}
		return fmt.Sprintf("%s, %s and %d %s", names[0], names[1], rest, noun)
	}
}

// mentionBody words the ping push: who pinged (the authors), then the table:
//
//	"otto mentioned you at the table with wren"
func mentionBody(others, authors []string) string {
	return joinNames(authors) + " mentioned you" + atTheTableWith(others)
}

// mentionSuffix is what a body gains when a ping goes with the reminder of the
// same table.
func mentionSuffix(authors []string) string {
	return " · " + joinNames(authors) + " mentioned you"
}

// sceneBody words the first reminder of a wait that began with a turn scene,
// worked out at send time (the scene's peers can change hands before it). It
// never quotes the situation (hidden from the lock screen, as no ping quotes its
// message), and has three cases:
//
//	their own peers:    "alice began a scene with Ser Ott"  (two: "… Ser Ott and Dame Orr")
//	else free peers:    "alice began a scene, with Brother Aldric free to play"
//	else (taken since): "alice began a scene"
//
// then the same " at the table with …" tail as every other push.
//
// If the focus player's name can't be read the body is "A scene began": the
// scene's title still says what it is, and the push never carries an empty name.
func sceneBody(others []string, focus string, own, free []string) string {
	body := focus + " began a scene"
	if focus == "" {
		body = "A scene began"
		own, free = nil, nil // without a name the peers have nothing to hang from
	}
	switch {
	case len(own) > 0:
		body += " with " + joinNames(own)
	case len(free) > 0:
		body += ", with " + joinNames(free) + " free to play"
	}
	return body + atTheTableWith(others)
}

// The two pushes sent at once (DECISIONS, "Notification help", and the words are
// the owner's). Neither uses a table's tag or "tables", which would replace a
// reminder on the screen.

// turnedOnPush proves the whole chain to a player who has just turned
// notifications on. It asks nothing, and has no body.
func turnedOnPush() pushPayload {
	return pushPayload{Title: "Notifications are on", Tag: "turned-on", URL: profileURL}
}

// testPush is the test a player asks for, carrying the id their page made.
func testPush(testID string) pushPayload {
	return pushPayload{
		Title: "Test notification", Body: "This device can hear from your tables.",
		Tag: "test", URL: profileURL, TestID: testID,
	}
}
