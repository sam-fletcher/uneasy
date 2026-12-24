package model

import "time"

// ReminderState summarises whether turn reminders will actually reach a
// player. It is deliberately a verdict rather than the raw settings: the UI
// needs to answer "can I expect a ping to reach them, or do I message them
// another way?", and the three inputs (the account's switch, device count,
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
	// A muted reminded wait is never reminded, so it carries no ReminderDueAt, and
	// its PlayerActivity.ReminderMuted is set so the line can say so.
	ReminderReminded ReminderState = "reminded"

	// ReminderMuted — the player muted this wait's reminders before any push went
	// about it. Such a wait would otherwise be scheduled, so the line says
	// "Reminders muted" (owner, 2026-12-24: the table sees the player chose this,
	// not that they missed their notifications). It is never ready: a muted wait
	// is a pending_notifications row, and that row's due_at is NOT NULL. It is
	// plain, never a warning, and it carries no ReminderDueAt: no reminder will go. A tab on an older build
	// draws nothing for a state it doesn't know, so it promises nothing either.
	// Off, no device and exhausted still win over the mute: each is true with or
	// without it, and tells the table more.
	ReminderMuted ReminderState = "muted"

	// ReminderReady — the account has notifications on and at least one
	// subscribed device, but nothing is pending. Normal for a player the game
	// isn't waiting on; also the half hour before the ticker notices a new
	// waitee.
	ReminderReady ReminderState = "ready"

	// ReminderNoDevice — notifications are on but no browser has ever completed
	// a subscription (or the last one was pruned as dead). This is the silent
	// failure the whole feature exists to surface: the player believes they
	// are covered and no ping can reach them.
	ReminderNoDevice ReminderState = "no_device"

	// ReminderOff — the account has notifications off. A deliberate choice, not
	// a fault, but it means only an out-of-band message will reach them.
	ReminderOff ReminderState = "off"

	// ReminderExhausted — the last reminder for this wait has gone, and no more
	// will. A wait gets five (handler/reminder_ladder.go), because the only
	// things that ever clear a timer are the player acting and the game ending —
	// neither of which happens to a game a group has quietly abandoned, and a
	// table nobody intends to finish should not nag its last waitee forever.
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
	// ReminderMuted is set for a muted wait that has had a push (ReminderReminded),
	// so the line can say the reminders are muted after the last notification.
	// A muted wait with nothing sent is ReminderMuted as the state instead.
	ReminderMuted bool `json:"reminder_muted"`
	// ReminderDueAt is set for ReminderScheduled (when the reminder goes) and for
	// ReminderReminded with a reminder still queued (when the next one goes). It
	// is already moved past the player's quiet hours, and nil for every other state.
	// A muted wait never has one: its reminders are never sent (owner, 2026-12-24).
	ReminderDueAt *time.Time `json:"reminder_due_at"`
	// LastSentAt is when the last push for this wait went. Set for
	// ReminderReminded, and for ReminderExhausted when it is known (a wait
	// already exhausted when the ladder arrived has none).
	LastSentAt *time.Time `json:"last_sent_at"`
}
