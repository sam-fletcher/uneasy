package model

import "time"

// ReminderState summarises whether turn reminders will actually reach a
// player. It is deliberately a verdict rather than the raw settings: the UI
// needs to answer "can I expect a ping to reach them, or do I message them
// another way?", and the three inputs (accounts.notifications_on, device count,
// pending timer) only mean something together.
//
// What this can and cannot know is worth stating, because the gap is the
// whole reason the "no_device" case exists. The server knows whether the
// account has notifications on, that at least one browser completed a push
// subscription, and where a timer stands. It cannot know whether the OS actually
// displayed the notification (Focus modes, DND, battery optimisation), whether
// anyone looked, or that a browser has since revoked permission — that last one
// reaches us only indirectly, when the relay 404/410s and
// handler/push_notifications.go prunes the subscription. So this type says what
// is *set up*, never what was *delivered*, and the UI copy must not promise
// more.
type ReminderState string

const (
	// ReminderScheduled — a pending_notifications row exists and no push has
	// been sent for this wait yet, so a reminder is queued. ReminderDueAt
	// carries when.
	ReminderScheduled ReminderState = "scheduled"

	// ReminderReminded — a push has been sent about this wait (a ladder reminder,
	// or a chat ping, which can come before any reminder), and more reminders are
	// still to come. LastSentAt carries when the last push of either kind went;
	// ReminderDueAt, when set, when the next reminder goes (owner, 2026-12-20).
	// A muted one carries PlayerActivity.ReminderMuted, so the line can say so,
	// and its ReminderDueAt is when the mute ends.
	ReminderReminded ReminderState = "reminded"

	// ReminderMuted — the player muted this table's reminders, or every table's,
	// and no push has gone about this wait. The line says "Reminders muted" and
	// when the next reminder goes (owner, 2026-12-24 and 2026-12-25: the table
	// sees the player chose this, not that they missed their notifications). It
	// is plain, never a warning. Off and no device still win over the mute, each
	// being true with or without it; the mute wins over exhausted, whose
	// reminders start again when it ends.
	ReminderMuted ReminderState = "muted"

	// ReminderReady — the account has notifications on and at least one
	// subscribed device, but nothing is pending. Normal for a player the game
	// isn't waiting on; also the half hour before the ticker notices a new
	// waitee.
	ReminderReady ReminderState = "ready"

	// ReminderNoDevice — the account is not switched off, but it has no device
	// subscribed: none was ever turned on, the player turned their last one off,
	// or it was pruned as dead. No push can reach them, and in the first and
	// last case they may believe one will.
	ReminderNoDevice ReminderState = "no_device"

	// ReminderOff — the account has notifications off. A deliberate choice, not
	// a fault, but it means only an out-of-band message will reach them.
	ReminderOff ReminderState = "off"

	// ReminderExhausted — the last reminder for this wait has gone, and no more
	// will unless its player restarts them from their Profile
	// (handler/reminder_restart.go). A wait gets five
	// (handler/reminder_ladder.go), because the only things that ever clear a
	// timer are the player acting and the game ending — neither of which happens
	// to a game a group has quietly abandoned, and a table nobody intends to
	// finish should not nag its last waitee forever.
	//
	// It is a distinct verdict rather than a flavour of "off" because it is
	// nobody's setting: the player still has notifications on and a device, and
	// if the table ever moves again their timer is deleted and rebuilt from the
	// start. What it tells a tablemate is that this particular silence has
	// already been noticed, and that a nudge now has to come from a person.
	ReminderExhausted ReminderState = "exhausted"
)

// PlayerActivity is one seat's presence and reminder summary, as served
// alongside the roster in GetGameState.
//
// LastActiveAt is "last had the table on screen" (migration 055), not socket
// state — live presence still arrives over the WebSocket as PresenceMember,
// and the two are deliberately separate because they have different
// lifetimes: one is a durable timestamp, the other evaporates on redeploy.
type PlayerActivity struct {
	PlayerID     int64      `json:"player_id"`
	LastActiveAt *time.Time `json:"last_active_at"`

	Reminder ReminderState `json:"reminder"`
	// ReminderMuted is set whenever the seat is muted, whatever the state: the
	// player row marks it on their chip, and a reminded wait's line says so. A
	// muted wait with nothing sent is also ReminderMuted as the state. For a seat
	// with a wait's row, ReminderDueAt is the mute's end after quiet hours; no
	// other field gives the end.
	ReminderMuted bool `json:"reminder_muted"`
	// ReminderDueAt is set for ReminderScheduled (when the reminder goes), for
	// ReminderReminded with a reminder still queued (when the next one goes) and
	// for a muted wait (when the mute ends and they start again; owner,
	// 2026-12-25). It is already moved past the player's quiet hours. It is nil
	// for every other state, and for a muted seat with no wait's row.
	ReminderDueAt *time.Time `json:"reminder_due_at"`
	// LastSentAt is when the last push for this wait went. Set for
	// ReminderReminded, and for ReminderExhausted when it is known (a wait
	// already exhausted when the ladder arrived has none).
	LastSentAt *time.Time `json:"last_sent_at"`
}
