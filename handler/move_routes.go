package handler

// move_routes.go — which write routes are moves. Two readers: the move audit,
// which holds every write route to a class (move_audit_integration_test.go), and
// EndMuteOnMove, to which any write that isn't listed here is a move.

import "strings"

// noGameRoutes are the write routes that change no game, each with why.
//
//nolint:goconst // each route says why in its own words, read down the table
var noGameRoutes = map[string]string{
	"POST /api/accounts":                  "account: signs up",
	"PATCH /api/accounts/me":              "account: a new name follows the player into their games, finished ones too",
	"POST /api/accounts/me/reminder-mute": "account: reminders",
	"POST /api/sessions":                  "account: signs in",
	"DELETE /api/sessions":                "account: signs out",
	"POST /api/passkeys/signup/begin":     "account: passkey",
	"POST /api/passkeys/signup/finish":    "account: passkey",
	"POST /api/passkeys/login/begin":      "account: passkey",
	"POST /api/passkeys/login/finish":     "account: passkey",
	"POST /api/passkeys/register/begin":   "account: passkey",
	"POST /api/passkeys/register/finish":  "account: passkey",
	"DELETE /api/passkeys/{id}":           "account: passkey",

	"POST /api/push-subscriptions":      "device: push notifications",
	"DELETE /api/push-subscriptions":    "device: push notifications",
	"POST /api/push-subscriptions/test": "device: push notifications",

	"POST /api/feedback":        "to the owner: feedback",
	"POST /api/reset-requests":  "to the owner: a password reset request",
	"POST /api/password-resets": "account: redeems a password reset",
	"POST /api/render-crashes":  "to the owner: a crash report",

	"POST /api/tables": "makes a table: there is no game yet",

	"POST /api/tables/{id}/activity":                "the player's own marker: last active",
	"POST /api/tables/{id}/reminder-mute":           "the player's own setting: reminders",
	"POST /api/tables/{id}/reminder-restart":        "the player's own setting: reminders",
	"PUT /api/tables/{id}/read-marker":              "the player's own marker: chat read",
	"POST /api/tables/{id}/read-marker/rewind":      "the player's own marker: chat read",
	"PUT /api/tables/{id}/seen/laws":                "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/rumors":              "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/rankings":            "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/tones":               "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/assets/{assetId}":    "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/retinues/{playerId}": "the player's own marker: seen",
	"PUT /api/tables/{id}/seen/rolls/{rollId}":      "the player's own marker: seen",

	"POST /api/tables/{id}/posts":            "chat, open in every phase",
	"PATCH /api/tables/{id}/posts/{postID}":  "chat, open in every phase",
	"DELETE /api/tables/{id}/posts/{postID}": "chat, open in every phase",

	"POST /api/tables/{id}/prologue/place-set-asides": "retired: answers an old tab",
	"POST /api/tables/{id}/prologue/committed-hearts": "retired: answers an old tab",
	"POST /api/tables/{id}/prologue/done":             "retired: answers an old tab",
}

// seatlessMoves are the moves that note no seat for the caller
// (middleware/seat.go), each with why that ends no mute. JoinTable queries the
// seat itself.
var seatlessMoves = map[string]string{
	"POST /api/tables/join": "joining isn't a turn",
}

// devRoutePrefix starts the /api/dev shortcuts, which set state up and are not
// anybody's move (UNEASY_DEV only).
const devRoutePrefix = "/api/dev/"

// isMoveRoute reports whether a write to route (a chi pattern) is a move at a
// table.
func isMoveRoute(method, route string) bool {
	_, noGame := noGameRoutes[method+" "+route]
	return !noGame && !strings.HasPrefix(route, devRoutePrefix)
}
