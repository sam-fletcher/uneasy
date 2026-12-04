package model

// Severity ranks chat-feed entries on a 0–100 ordered scale. Player messages
// always carry severity 0 (and are filtered separately by author_id, never by
// threshold). System posts pick the named tier that fits the event.
//
// The named tiers leave gaps so new tiers can slot in without renumbering.
// Filtering in the chat is a single threshold ("show severity >= N"): the
// "Hide edits" switch cuts at SeverityDefault, and the unread badge and the
// profile page's counts use the same bar.
//
// See PUBLIC_RECORD_SIDEBAR_SPEC.md, Part 2.
const (
	SeverityPlayerMessage int32 = 0 // Player messages; never filtered by threshold.
	// SeverityTrace is everything the "Hide edits" switch hides: a player
	// rewording something that already exists (an asset's name, a marginalia, a
	// law, a rumor), and no-ops (a plan option that found nothing left to act on,
	// a leverage stage skipped because no one has a die to add). The focus passing
	// to the next player sits here too, as an exception: the table already shows
	// whose turn it is. It does not change what the table knows.
	//
	// There used to be a Minor tier (25) between this and Default, and nothing
	// told the two apart: the chat drew both faint and hid both together. Rows
	// posted at 25 before it was removed are still below the Default bar, so they
	// stay hidden and drawn faint.
	SeverityTrace     int32 = 10
	SeverityDefault   int32 = 50  // Notable player actions (plan cancelled).
	SeverityImportant int32 = 75  // Outcomes (plan resolved, ranking update).
	SeverityBoundary  int32 = 100 // Structural anchors (row/scene/plan starts).
)
