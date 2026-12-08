package handler

// push_notifications.go — the Session 3 notification ticker
// (adr/NOTIFICATIONS_PLAN.md): reconciles pending_notifications against
// ComputeWaitState's current waitee set for every non-ended game (plus any
// ended game with leftover rows), then sends (and re-bumps, or prunes dead
// subscriptions for) every row past due_at.
//
// NOT notify.go — that's the unrelated Discord webhook for feedback/reset-
// request submissions (adr/FEEDBACK_AND_RESET_PLAN.md). This file's sole
// caller is the minute-ticker goroutine in cmd/server/main.go (the same
// pattern as expireSessionsDaily); it never runs on the request path.

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// vapidPublicKey, vapidPrivateKey, and vapidSubject are set once at startup
// by SetVAPIDKeys, mirroring the discordWebhookURL pattern in notify.go.
// Left empty in dev (and any deploy that hasn't set the VAPID_* env vars
// yet) — sendGroup falls back to a structured stdout log instead of sending.
var (
	vapidPublicKey  string
	vapidPrivateKey string
	vapidSubject    string
)

// SetVAPIDKeys configures the VAPID keypair used to sign push messages and
// the "sub" claim identifying this application server to the push service
// (an operator email or https:// URL). Call once from main.go before serving
// requests.
func SetVAPIDKeys(publicKey, privateKey, subject string) {
	vapidPublicKey = publicKey
	vapidPrivateKey = privateKey
	vapidSubject = subject
}

// pushPostTimeout bounds a single push send. Encryption is CPU-bound and
// fast; this is really a network timeout against the push relay (FCM,
// Mozilla autopush, Apple).
const pushPostTimeout = 10 * time.Second

// pushTTLSeconds tells the push relay how long to hold an undelivered
// message before giving up. A day is plenty — a repeat ping fires at the
// player's cadence regardless, so nothing is lost by not holding longer.
const pushTTLSeconds = 24 * 60 * 60

// reminderGiveUpDays is how long a single uninterrupted wait may run before
// reminders about it stop entirely.
//
// Reminders already back off as a wait ages (RebumpPendingNotification), but
// backoff alone can never reach silence — it is capped at 72 hours so it
// cannot quietly become silence by accident. This is the constant that ends
// it, and it exists because nothing else does: a timer is cleared only by the
// player acting or by the game ending, and a group that has drifted away from
// a table does neither. Before this, such a table pinged its last waitee at
// their chosen cadence indefinitely, and the only remedy was switching
// reminders off for every table at once.
//
// 30 days deliberately errs long. A nudge in week three is exactly the kind of
// thing that restarts a stalled play-by-post game; the cost of waiting that
// long to give up is a handful of extra pings, spread days apart by the
// backoff, while the cost of giving up too early is a game that quietly dies.
//
// Passed as a query argument rather than written into the SQL because two
// independent queries must agree on it: the send path
// (ListDueNotificationsWithSubscriptions) stops selecting the row, and the
// Retinue header (ListPlayerActivityByGame) has to report that as
// ReminderExhausted instead of reading the row's now-stale due_at as a promise.
const reminderGiveUpDays = 30

// pushTitle is fixed across every notification (settled decisions table,
// adr/NOTIFICATIONS_PLAN.md) — v1 has exactly one notification shape.
const pushTitle = "Uneasy — your move"

// pushPayload is the JSON body of every push message this server sends. The
// Session 4 service worker reads title/body directly into showNotification,
// tag so a repeat ping replaces rather than stacks, and url as the deep link
// for notificationclick.
type pushPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag"`
	URL   string `json:"url"`
}

// reminderSeat is one player at a table, as the reminder wording needs them.
type reminderSeat struct {
	id   int64
	name string
}

// reminderBody words the "waiting on you" push for recipientID, naming the
// other players at the table so a player in several games can tell which one
// is calling. Tablemates are named by display name, never the join code, and
// the recipient is left out. Two named at most; the rest are counted:
//
//	2 players: "... at the table with wren"
//	3 players: "... at the table with otto and wren"
//	5 players: "... at the table with otto, wren and 2 others"
//
// With no tablemates (a solo roster, or a failed roster read that passed nil)
// it keeps the plain copy the reminder had before it named anyone.
func reminderBody(recipientID int64, table []reminderSeat) string {
	others := tablemateNames(recipientID, table)
	if len(others) == 0 {
		return "The game is waiting on you!"
	}
	return "The game is waiting on you at the table with " + joinNames(others)
}

// tablemateNames lists the display names of everyone at table but recipientID.
func tablemateNames(recipientID int64, table []reminderSeat) []string {
	var others []string
	for _, s := range table {
		if s.id != recipientID {
			others = append(others, s.name)
		}
	}
	return others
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

// mentionTitle is the title of a push that is only about pings. A ping never
// quotes the message (owner, 2026-12-05).
const mentionTitle = "Uneasy — you were mentioned"

// mentionBody words the ping push for recipientID: who pinged them (the
// authors, never a peer's name), then the same tablemate wording as the wait
// reminder so a player in several games can tell which one is calling:
//
//	"otto mentioned you at the table with wren"
//
// With no tablemates it is just "otto mentioned you".
func mentionBody(recipientID int64, table []reminderSeat, authors []string) string {
	body := joinNames(authors) + " mentioned you"
	if others := tablemateNames(recipientID, table); len(others) > 0 {
		body += " at the table with " + joinNames(others)
	}
	return body
}

// mentionSuffix is what a wait reminder gains when a ping is due in the same
// tick for the same player and game: one push, not two.
func mentionSuffix(authors []string) string {
	return " · " + joinNames(authors) + " mentioned you"
}

// sceneTitle is the title of a push that is (or leads with) a scene's start. Its
// words are the owner's (2026-12-07, DECISIONS "Setting a scene").
const sceneTitle = "Uneasy — a scene with you"

// sceneBody words the push for a turn scene's start, worked out at send time
// (the scene's peers can change hands between the post and the push). It never
// quotes the situation (hidden from the lock screen, as no ping quotes its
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
func sceneBody(recipientID int64, table []reminderSeat, focus string, own, free []string) string {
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
	if others := tablemateNames(recipientID, table); len(others) > 0 {
		body += " at the table with " + joinNames(others)
	}
	return body
}

// sceneSuffix is what a wait reminder gains when a scene's start is due in the
// same tick for the same player and game: the same one-push rule as chat pings.
func sceneSuffix(focus string) string {
	if focus == "" {
		return " · a scene began"
	}
	return " · " + focus + " began a scene"
}

// sceneFocusName is the display name of whoever began sceneID, or "" when it
// can't be read (a failed read is logged). It reads the player row, not the
// roster, so a failed roster read leaves the name intact.
func sceneFocusName(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, sceneID int64) string {
	scene, err := q.GetSceneByID(ctx, sceneID)
	if err != nil {
		logger.WarnContext(ctx, "scene ping: scene read failed", "err", err, "scene_id", sceneID)
		return ""
	}
	focus, err := q.GetPlayerByID(ctx, scene.FocusPlayerID)
	if err != nil {
		logger.WarnContext(ctx, "scene ping: focus player read failed", "err", err, "scene_id", sceneID)
		return ""
	}
	return focus.DisplayName
}

// sceneNames reads who began sceneID and which of its peers the recipient plays
// (own) or nobody does yet (free). A read that fails leaves its part empty, and
// sceneBody words what is left; it is never a reason to drop the scene's ping.
func sceneNames(
	ctx context.Context, q *dbgen.Queries, logger *slog.Logger, recipientID, sceneID int64,
) (focus string, own, free []string) {
	focus = sceneFocusName(ctx, q, logger, sceneID)
	peers, err := q.ListScenePeers(ctx, sceneID)
	if err != nil {
		logger.WarnContext(ctx, "scene ping: peers read failed", "err", err, "scene_id", sceneID)
		return focus, nil, nil // still worth "alice began a scene"
	}
	ids := make([]int64, 0, len(peers))
	for _, sp := range peers {
		ids = append(ids, sp.PeerAssetID)
	}
	assets, err := q.ListAssetsByIDs(ctx, ids)
	if err != nil {
		logger.WarnContext(ctx, "scene ping: peer names read failed", "err", err, "scene_id", sceneID)
		return focus, nil, nil
	}
	name := make(map[int64]string, len(assets))
	for _, a := range assets {
		name[a.ID] = a.Name
	}
	for _, sp := range peers { // ListScenePeers is ordered by asset id, so the names are stable
		switch {
		case sp.ControllerPlayerID == nil:
			free = append(free, name[sp.PeerAssetID])
		case *sp.ControllerPlayerID == recipientID:
			own = append(own, name[sp.PeerAssetID])
		}
	}
	return focus, own, free
}

// buildPushPayload encodes one reminder for gameID with the given body. Split
// out from sendGroup so tests can assert on the encoding without a network
// round trip (mirrors formatDiscordMessage in notify.go).
func buildPushPayload(gameID int64, body string) ([]byte, error) {
	return buildTitledPushPayload(gameID, pushTitle, body)
}

// buildTitledPushPayload is buildPushPayload with a chosen title. A ping and a
// wait reminder share one tag per game ("game-<id>"), so the device replaces
// the earlier notification rather than stacking two.
func buildTitledPushPayload(gameID int64, title, body string) ([]byte, error) {
	return json.Marshal(pushPayload{
		Title: title,
		Body:  body,
		Tag:   fmt.Sprintf("game-%d", gameID),
		URL:   fmt.Sprintf("/table/%d", gameID),
	})
}

// tableFor loads gameID's roster for the push wording. A failed roster read is
// logged and nil comes back, which words the plain copy: the names are
// decoration on the ping, and a reminder is not worth dropping over them.
func tableFor(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, gameID int64) []reminderSeat {
	roster, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		logger.WarnContext(ctx, "push notify: load roster for reminder wording failed",
			"err", err, "game_id", gameID)
		return nil
	}
	table := make([]reminderSeat, 0, len(roster))
	for _, p := range roster {
		table = append(table, reminderSeat{id: p.ID, name: p.DisplayName})
	}
	return table
}

// reminderBodyFor words the reminder for playerID in gameID.
func reminderBodyFor(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, playerID, gameID int64) string {
	return reminderBody(playerID, tableFor(ctx, q, logger, gameID))
}

// RunNotificationTick is one full reconcile+send pass across every game that
// needs it — every non-ended game, plus any ended game with leftover
// pending_notifications rows (reconcileWaitees clears those; see
// ListGamesNeedingNotificationReconcile) — the body of the minute-ticker
// goroutine in cmd/server/main.go. Exported so that goroutine (and tests) can
// drive it directly.
func RunNotificationTick(ctx context.Context, store *db.Store, logger *slog.Logger) {
	gameIDs, err := store.Q.ListGamesNeedingNotificationReconcile(ctx)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: list games failed", "err", err)
		return
	}
	for _, gameID := range gameIDs {
		if err := reconcileWaitees(ctx, store.Q, gameID); err != nil {
			logger.ErrorContext(ctx, "notification tick: reconcile failed", "game_id", gameID, "err", err)
		}
	}
	sendDueNotifications(ctx, store, logger)
}

// reconcileWaitees upserts a pending_notifications row for every player
// ComputeWaitState currently names for gameID (skipping accounts whose
// cadence is off), then deletes any row for a player no longer named —
// clear-on-act falls out for free, and re-blocking later starts a fresh
// timer.
func reconcileWaitees(ctx context.Context, q *dbgen.Queries, gameID int64) error {
	ws, err := ComputeWaitState(ctx, q, gameID)
	if err != nil {
		return err
	}
	for _, playerID := range ws.ActingPlayerIDs {
		if err := q.UpsertPendingNotification(ctx, dbgen.UpsertPendingNotificationParams{
			GameID:   gameID,
			PlayerID: playerID,
		}); err != nil {
			return err
		}
	}
	// != ALL(NULL::bigint[]) is NULL (not true) for every row, which would
	// leave every timer running instead of clearing them — pgx encodes a nil
	// slice as SQL NULL, so an empty-but-non-nil slice must be passed
	// explicitly when nobody is currently waiting.
	playerIDs := ws.ActingPlayerIDs
	if playerIDs == nil {
		playerIDs = []int64{}
	}
	return q.DeleteDepartedPendingNotifications(ctx, dbgen.DeleteDepartedPendingNotificationsParams{
		GameID:    gameID,
		PlayerIds: playerIDs,
	})
}

// dueGroup collapses ListDueNotificationsWithSubscriptions's one-row-per-
// subscription result into one entry per due player, since sending and
// re-bumping both operate at player granularity.
type dueGroup struct {
	playerID     int64
	gameID       int64
	joinCode     string
	cadenceHours *int16
	subs         []dueSub
}

type dueSub struct {
	id                     int64
	endpoint, p256dh, auth string
}

// groupDueNotifications collapses rows (one per (notification, subscription)
// pair, per the LEFT JOIN in ListDueNotificationsWithSubscriptions) into one
// dueGroup per player, preserving row order.
func groupDueNotifications(rows []dbgen.ListDueNotificationsWithSubscriptionsRow) []dueGroup {
	groups := make(map[int64]*dueGroup, len(rows))
	order := make([]int64, 0, len(rows))
	for _, row := range rows {
		g, ok := groups[row.PlayerID]
		if !ok {
			g = &dueGroup{
				playerID:     row.PlayerID,
				gameID:       row.GameID,
				joinCode:     row.JoinCode,
				cadenceHours: row.NotifyCadenceHours,
			}
			groups[row.PlayerID] = g
			order = append(order, row.PlayerID)
		}
		if row.SubscriptionID != nil {
			g.subs = append(g.subs, dueSub{
				id:       *row.SubscriptionID,
				endpoint: *row.Endpoint,
				p256dh:   *row.P256dh,
				auth:     *row.Auth,
			})
		}
	}
	out := make([]dueGroup, 0, len(order))
	for _, playerID := range order {
		out = append(out, *groups[playerID])
	}
	return out
}

// sendDueNotifications sends (or dev-logs) every group past due_at, then
// re-bumps or clears its timer regardless of send outcome — a failed or
// subscription-less send still needs its timer moved forward so it doesn't
// fire again every tick until the cadence elapses.
//
// Waits older than reminderGiveUpDays are not returned at all, so they are
// neither sent nor re-bumped: their rows sit inert with a due_at in the past
// until the player acts or the game moves and reconcileWaitees clears them.
func sendDueNotifications(ctx context.Context, store *db.Store, logger *slog.Logger) {
	rows, err := store.Q.ListDueNotificationsWithSubscriptions(ctx, reminderGiveUpDays)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: list due failed", "err", err)
		return
	}
	// Pings are claimed (and marked announced) after the wait list is read and
	// before anything is sent. They live apart from the wait timer: a ping reminds
	// once and ignores the bell's mute, so nothing below touches the mute.
	pings := claimDuePings(ctx, store, logger)
	for _, g := range groupDueNotifications(rows) {
		p := pings[g.playerID]
		delete(pings, g.playerID) // one push for the player, not two
		sendGroup(ctx, store, logger, g, p)
	}
	for _, p := range pings {
		sendPing(ctx, store, logger, p)
	}
}

// sceneStartedCode is the system_code of the post a turn scene's start pings
// ride on (EmitSystemPostPinging in CreateScene).
const sceneStartedCode = "scene.started"

// pingGroup is every ping claimed this tick for one player (seat), grouped so
// they get one push however many posts mentioned them.
type pingGroup struct {
	playerID  int64
	gameID    int64
	accountID int64
	// authors are the pinging players' display names, never a peer's, in order
	// of first mention.
	authors []string
	// sceneID is the latest turn scene whose start pinged this player, or nil.
	// A scene's start is a ping with no author, so it is never in authors.
	sceneID *int64
}

// claimDuePings claims every due ping (ClaimDueMentions stamps announced_at as
// it selects) and groups them by player. A failed claim is logged and sends
// nothing: nothing was marked, so the next tick finds them again.
func claimDuePings(ctx context.Context, store *db.Store, logger *slog.Logger) map[int64]*pingGroup {
	rows, err := store.Q.ClaimDueMentions(ctx)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: claim due mentions failed", "err", err)
		return nil
	}
	out := make(map[int64]*pingGroup)
	seenAuthor := make(map[[2]int64]bool)
	for _, r := range rows {
		// A group exists only once a row gives it something to say: a scene, or an
		// author. A row with neither (some other system post) makes no push, so a
		// group never reaches mentionBody with nobody to name.
		isScene := r.SystemCode != nil && *r.SystemCode == sceneStartedCode && r.SceneID != nil
		if !isScene && (r.AuthorID == nil || r.AuthorName == nil) {
			continue
		}
		g, ok := out[r.PlayerID]
		if !ok {
			g = &pingGroup{playerID: r.PlayerID, gameID: r.GameID, accountID: r.AccountID}
			out[r.PlayerID] = g
		}
		if isScene {
			// Rows come ordered by post id, so the last one is the latest scene.
			g.sceneID = r.SceneID
			continue
		}
		if k := [2]int64{r.PlayerID, *r.AuthorID}; !seenAuthor[k] {
			seenAuthor[k] = true
			g.authors = append(g.authors, *r.AuthorName)
		}
	}
	return out
}

// pingTitleAndBody words a ping-only push. A scene's start leads (its title and
// body), then chat pings follow as the same " · otto mentioned you" suffix a
// wait reminder gets; with no scene it is the plain chat-ping push.
func pingTitleAndBody(ctx context.Context, q *dbgen.Queries, logger *slog.Logger, p *pingGroup) (title, body string) {
	table := tableFor(ctx, q, logger, p.gameID)
	if p.sceneID != nil {
		focus, own, free := sceneNames(ctx, q, logger, p.playerID, *p.sceneID)
		body = sceneBody(p.playerID, table, focus, own, free)
		if len(p.authors) > 0 {
			body += mentionSuffix(p.authors)
		}
		return sceneTitle, body
	}
	return mentionTitle, mentionBody(p.playerID, table, p.authors)
}

// sendPing delivers a ping-only push: no wait for this player is due this tick
// (or it is muted, which a ping deliberately ignores).
func sendPing(ctx context.Context, store *db.Store, logger *slog.Logger, p *pingGroup) {
	subs, err := store.Q.ListPushSubscriptionsByAccount(ctx, p.accountID)
	if err != nil {
		logger.WarnContext(ctx, "push notify: list subscriptions for ping failed", "err", err, "player_id", p.playerID)
		return
	}
	dsubs := make([]dueSub, 0, len(subs))
	for _, sub := range subs {
		dsubs = append(dsubs, dueSub{id: sub.ID, endpoint: sub.Endpoint, p256dh: sub.P256dh, auth: sub.Auth})
	}
	if vapidPublicKey == "" || vapidPrivateKey == "" {
		logger.InfoContext(ctx, "push notification: ping (VAPID keys unset)",
			"player_id", p.playerID, "game_id", p.gameID, "subscriptions", len(dsubs), "authors", len(p.authors))
		return
	}
	title, body := pingTitleAndBody(ctx, store.Q, logger, p)
	payload, err := buildTitledPushPayload(p.gameID, title, body)
	if err != nil {
		logger.ErrorContext(ctx, "notification tick: encode ping payload failed", "err", err, "player_id", p.playerID)
		return
	}
	deliverPush(ctx, store, logger, dsubs, payload)
}

// sendPushFunc is sendPush behind a variable so tests can capture exactly what
// would go out (title, body, tag) without decrypting a real push message.
var sendPushFunc = sendPush

// deliverPush sends payload to every subscription, pruning the dead ones.
func deliverPush(ctx context.Context, store *db.Store, logger *slog.Logger, subs []dueSub, payload []byte) {
	for _, sub := range subs {
		prune, sendErr := sendPushFunc(ctx, sub.endpoint, sub.p256dh, sub.auth, payload)
		if sendErr != nil {
			logger.WarnContext(ctx, "push notify: send failed", "err", sendErr, "subscription_id", sub.id)
			continue
		}
		if prune {
			if err := store.Q.DeletePushSubscriptionByID(ctx, sub.id); err != nil {
				logger.WarnContext(ctx, "push notify: prune failed", "err", err, "subscription_id", sub.id)
			}
		}
	}
}

// waitBodyWithPings is the wait reminder's body plus a suffix for each kind of
// ping due with it: a scene's start first, then chat pings.
func waitBodyWithPings(
	ctx context.Context, q *dbgen.Queries, logger *slog.Logger, playerID, gameID int64, pings *pingGroup,
) string {
	table := tableFor(ctx, q, logger, gameID)
	body := reminderBody(playerID, table)
	if pings == nil {
		return body
	}
	if pings.sceneID != nil {
		body += sceneSuffix(sceneFocusName(ctx, q, logger, *pings.sceneID))
	}
	if len(pings.authors) > 0 {
		body += mentionSuffix(pings.authors)
	}
	return body
}

// sendGroup sends one wait reminder and re-bumps its timer. pings (nil for none)
// holds what fell due in the same tick for the same player and game; if there is
// anything the one push carries the wait's title and body plus a
// " · alice began a scene" suffix for a scene's start, then a
// " · <names> mentioned you" suffix for chat pings (the ping rows are already
// marked announced).
func sendGroup(ctx context.Context, store *db.Store, logger *slog.Logger, g dueGroup, pings *pingGroup) {
	if vapidPublicKey == "" || vapidPrivateKey == "" {
		logger.InfoContext(ctx, "push notification (VAPID keys unset)",
			"player_id", g.playerID, "game_id", g.gameID, "subscriptions", len(g.subs),
			"with_pings", pings != nil)
	} else {
		body := waitBodyWithPings(ctx, store.Q, logger, g.playerID, g.gameID, pings)
		if payload, err := buildPushPayload(g.gameID, body); err != nil {
			logger.ErrorContext(ctx, "notification tick: encode payload failed", "err", err, "player_id", g.playerID)
		} else {
			deliverPush(ctx, store, logger, g.subs, payload)
		}
	}
	rebumpOrClear(ctx, store, logger, g.playerID, g.cadenceHours)
}

// sendPush POSTs one encrypted push message to a subscription's endpoint.
// Returns prune=true when the relay responds 404/410 — the standard signal
// that the subscription is dead and its row should be deleted, per the Web
// Push protocol. No retries: the caller re-bumps due_at regardless, so a
// failed send is simply tried again next cadence.
func sendPush(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (prune bool, err error) {
	sendCtx, cancel := context.WithTimeout(ctx, pushPostTimeout)
	defer cancel()

	resp, err := webpush.SendNotificationWithContext(sendCtx, payload, &webpush.Subscription{
		Endpoint: endpoint,
		Keys:     webpush.Keys{Auth: auth, P256dh: p256dh},
	}, &webpush.Options{
		Subscriber:      vapidSubject,
		VAPIDPublicKey:  vapidPublicKey,
		VAPIDPrivateKey: vapidPrivateKey,
		TTL:             pushTTLSeconds,
	})
	if err != nil {
		return false, err
	}
	defer func() { _ = resp.Body.Close() }()
	return resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone, nil
}

// rebumpOrClear advances playerID's timer to now+cadence, or — if the
// account's cadence has gone NULL (disabled) since the row was inserted —
// deletes the row outright. There is nothing to re-bump to for a disabled
// cadence, and re-enabling while still waiting re-inserts on the next
// reconcile tick, mirroring the enable-mid-wait behavior in
// UpsertPendingNotification.
func rebumpOrClear(ctx context.Context, store *db.Store, logger *slog.Logger, playerID int64, cadenceHours *int16) {
	if cadenceHours == nil {
		if err := store.Q.DeletePendingNotification(ctx, playerID); err != nil {
			logger.WarnContext(ctx, "push notify: clear disabled-cadence timer failed",
				"err", err, "player_id", playerID)
		}
		return
	}
	if err := store.Q.RebumpPendingNotification(ctx, dbgen.RebumpPendingNotificationParams{
		CadenceHours: int32(*cadenceHours),
		PlayerID:     playerID,
	}); err != nil {
		logger.WarnContext(ctx, "push notify: rebump failed", "err", err, "player_id", playerID)
	}
}
