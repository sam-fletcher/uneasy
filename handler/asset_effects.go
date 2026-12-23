package handler

// asset_effects.go — shared mechanical asset effects reused across plan
// handlers (break, transfer). These wrap the canonical DB ops + WebSocket
// broadcasts + chat-log emission so each plan's make/mar code doesn't
// re-implement (and drift from) the same sequence.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// breakVerb returns the past-tense verb for a break action's chat log: "broke"
// for a normal tear, or "destroyed" when that tear removed the asset's last
// marginalia. Centralises the phrasing shared by every plan that breaks.
func breakVerb(destroyed bool) string {
	if destroyed {
		return "destroyed"
	}
	return "broke"
}

// breakSeverity is the log severity of a break: Important when the breaker is
// not the asset's owner, Default when a player breaks their own. A break of
// someone else's asset is something done to them, so the owner must get the
// important-unread marker (owner ruling, 2026-11-03); one's own break is a cost
// they chose, and stays routine bookkeeping. Every plan and shake-up break line
// takes its severity from here so the rule can't drift between plans.
func breakSeverity(ownerID, actorID int64) int32 {
	if ownerID != actorID {
		return model.SeverityImportant
	}
	return model.SeverityDefault
}

// brokenAssetPrompt returns the trailing clause inviting an asset's owner to
// narrate the effect of a break: " <Owner>, how has the asset changed?". It
// returns "" when the tear destroyed the asset — nothing remains to re-describe,
// and a separate asset.destroyed post already records the loss.
func brokenAssetPrompt(ctx context.Context, q *dbgen.Queries, ownerID int64, destroyed bool) string {
	if destroyed {
		return ""
	}
	return fmt.Sprintf(" %s, how has the asset changed?", playerDisplayName(ctx, q, ownerID))
}

// brokenAssetDetail is brokenAssetPrompt prefixed with the text of the marginalia
// just torn, for plan break logs whose flavour line doesn't already quote it. The
// marginalia text stays quoted (only asset names are bolded — see assetMark).
//
// m == nil is the blank-asset break (see breakAsset): there is no torn text to
// quote, and the break always destroys, so this contributes nothing.
func brokenAssetDetail(
	ctx context.Context,
	q *dbgen.Queries,
	ownerID int64,
	m *dbgen.Marginalium,
	destroyed bool,
) string {
	if m == nil {
		return brokenAssetPrompt(ctx, q, ownerID, destroyed)
	}
	return fmt.Sprintf(
		" The torn marginalia read %s.",
		curlyQuote(m.Text),
	) + brokenAssetPrompt(
		ctx,
		q,
		ownerID,
		destroyed,
	)
}

// breaker names who a break belongs to, so a break need not use one player id for
// four different jobs (owner, 2026-12-06; principle 9, "What the demander knows").
//
// Almost always one player does it all and ownBreak names them. A Make Demands
// perform-steps winner (the stand-in) directs the preparer's steps, but in the story
// it is the preparer's character who breaks, so the two come apart:
//
//   - Player is whose break it is in the story. It is the stored torn_by, the id on
//     the marginalia.torn and visibility-grant events, and the player who reads the
//     asset's secrets afterwards: what a break uncovers goes to the character who
//     broke it.
//   - ChosenBy is who made the choice at the table. The tear's news skips them
//     (they chose it, so it is no news to them: asset_news.go, WHOSE CHANGE) and the
//     destruction post's severity is theirs (a stand-in breaking the preparer's own
//     asset is still something done to the preparer).
//
// breakerFor builds the pair for a route a stand-in can drive.
type breaker struct {
	Player   int64
	ChosenBy int64
}

// ownBreak is a break whose breaker did everything: no stand-in, or a player acting
// in their own role.
func ownBreak(playerID int64) breaker { return breaker{Player: playerID, ChosenBy: playerID} }

// breakerFor names the breaker for a step the plan's preparer would take, driven
// by actorID. When actorID is the Make Demands winner of the perform option, the
// break is the preparer's in the story and the winner's choice. The winner is read
// off the plan (performStepsWinner), never inferred from who clicked: every caller
// has already refused anyone else (requireResolutionActor, actsForPreparer).
// A winner who is the preparer changes nothing.
//
// A failed read answers the actor's own break and the error, which a caller about
// to write the break returns: it would credit the tear, and reveal the secrets, to
// the stand-in.
func breakerFor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, actorID int64) (breaker, error) {
	winner, err := performStepsWinner(ctx, q, plan)
	if err != nil {
		return ownBreak(actorID), err
	}
	return breakerWith(plan, winner, actorID), nil
}

// breakerWith is breakerFor with the plan's perform_steps winner (0 for none) already read.
func breakerWith(plan *dbgen.Plan, standIn, actorID int64) breaker {
	if standIn != 0 && standIn != plan.PreparerID && standIn == actorID {
		return breaker{Player: plan.PreparerID, ChosenBy: standIn}
	}
	return ownBreak(actorID)
}

// breakerShown is breakerFor for announcing an effect already committed, when
// there is nothing left to refuse: a failed read is logged and names the actor.
func breakerShown(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, actorID int64) breaker {
	by, err := breakerFor(ctx, q, plan, actorID)
	if err != nil {
		logFailure(ctx, "read failed", err, "otherwise", "the line names the actor")
	}
	return by
}

// breakMarginalia performs the canonical "break an asset" effect: tear one
// marginalia, reveal the asset's secrets to the breaker, broadcast the
// tear, and — if that was the asset's last intact marginalia — destroy the
// asset and emit the asset.destroyed events. Returns whether the asset was
// destroyed.
//
// This is the single source of truth for breaking; see the rules glossary
// ("Break = tear off one marginalia; all 4 gone → destroyed"). The standalone
// asset tear endpoint (assets.go) predates this helper and inlines the same
// sequence.
//
// It is a thin wrapper over breakAsset for the ~10 callers that always hold a
// concrete marginalium; reach for breakAsset directly when the target may be
// blank.
func breakMarginalia(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	m *dbgen.Marginalium,
	by breaker,
) (destroyed bool, err error) {
	return breakAsset(ctx, q, manager, asset, m, by)
}

// breakAsset is breakMarginalia widened to cover the blank asset — one carrying
// no marginalia rows at all (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md, D3).
//
// m != nil is the ordinary break: tear that marginalium, then destroy the asset
// if it was the last intact one.
//
// m == nil means the asset is blank, so there is nothing to tear and the break
// lands on the asset itself: it is destroyed outright. That skips the tear and,
// with it, the secret-visibility grant the tear implies — the grant is a
// consequence of turning the marginalia over, and nothing is turned over here.
// Without this branch a blank asset is invulnerable: every break site names a
// marginalia, and DestroyIfAllMarginaliaTorn is guarded by an EXISTS on the same
// table. That guard is deliberately left alone — the blank case is settled
// before any tear, so the query's "all torn ⇒ destroyed" invariant stays honest.
//
// Callers are responsible for checking blankness before passing nil; see
// resolveBreakTarget, which does it from a request's optional marginalia id.
func breakAsset(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	m *dbgen.Marginalium,
	by breaker,
) (destroyed bool, err error) {
	destroyed, err = breakAssetWrites(ctx, q, asset, m, by)
	if err != nil {
		return false, err
	}
	announceBreak(ctx, q, manager, asset, m, by, destroyed)
	return destroyed, nil
}

// breakAssetWrites is breakAsset's database half: the tear (or the outright
// destroy of a blank asset), the secret-visibility grant and the destroy-if-all-torn
// check, and nothing that reaches a client. A plan route that must decide between
// the tear and its announcement calls this through the transaction's queries and
// announceBreak later; its announcement still waits for the commit, because the
// transaction's manager is held (tx.go).
//
// It locks the asset before it touches the note. The order everywhere is the plan row,
// then assets (by id), then marginalia (LockAssetsByIDs): tearing the note first and
// reaching for the asset after (the destroy) deadlocks against a move that holds the
// asset and tears the same note. A caller that already holds the lock uses
// breakLockedAssetWrites and saves the round trip.
func breakAssetWrites(
	ctx context.Context,
	q *dbgen.Queries,
	asset *dbgen.Asset,
	m *dbgen.Marginalium,
	by breaker,
) (destroyed bool, err error) {
	if _, err = q.LockAssetsByIDs(ctx, []int64{asset.ID}); err != nil {
		return false, err
	}
	return breakLockedAssetWrites(ctx, q, asset, m, by)
}

// breakLockedAssetWrites is breakAssetWrites for a caller whose transaction already
// holds the asset's lock (LockAssetsByIDs).
func breakLockedAssetWrites(
	ctx context.Context,
	q *dbgen.Queries,
	asset *dbgen.Asset,
	m *dbgen.Marginalium,
	by breaker,
) (destroyed bool, err error) {
	if m == nil {
		if err = q.DestroyAsset(ctx, asset.ID); err != nil {
			return false, err
		}
		// The break that destroys a blank asset is a tear with no note to name
		// (the blue dot goes on the card's note count).
		if err = recordAssetNews(ctx, q, asset.ID, newsNoteTorn, nil, &by.ChosenBy); err != nil {
			return false, err
		}
		return true, nil
	}

	torn, err := q.TearMarginalia(ctx, dbgen.TearMarginaliaParams{
		ID:       m.ID,
		TornByID: &by.Player,
	})
	if err != nil {
		return false, err
	}
	// The tear is news to everyone but whoever chose it, the asset's owner above all
	// (asset_news.go; a stand-in's tear skips the stand-in, not the preparer). Recorded before the grant below, so a breaker's learned
	// secret sorts after the tear that taught it; and only when this call tore the
	// note, so a second, racing tear of the same note records nothing.
	if torn > 0 {
		if err = recordAssetNews(ctx, q, asset.ID, newsNoteTorn, &m.ID, &by.ChosenBy); err != nil {
			return false, err
		}
	}

	// Tearing reveals the asset's current secrets to the breaker: the character who
	// broke it, which for a stand-in's break is the preparer's, not the stand-in's
	// (idempotent — a no-op if already visible).
	_ = q.GrantSecretVisibilityForAsset(ctx, dbgen.GrantSecretVisibilityForAssetParams{
		AssetID:  asset.ID,
		PlayerID: by.Player,
	})

	// If that was the last intact marginalia, the asset is destroyed.
	destroyedRows, _ := q.DestroyIfAllMarginaliaTorn(ctx, asset.ID)
	return destroyedRows > 0, nil
}

// announceBreak is breakAsset's other half: the marginalia.torn and visibility-grant
// events for a tear, then the asset.destroyed event and system post when the break
// destroyed the asset. It runs after breakAssetWrites; when the writes are in a
// transaction, pass its held manager so the events go out with the commit.
func announceBreak(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	m *dbgen.Marginalium,
	by breaker,
	destroyed bool,
) {
	if m != nil {
		broadcastEvent(ctx, manager, asset.GameID, model.EventMarginaliaTorn, model.MarginaliaTornPayload{
			AssetID:  asset.ID,
			Position: m.Position,
			TornByID: by.Player,
		})
		broadcastEvent(ctx, manager, asset.GameID, model.EventSecretVisibilityGrant, model.SecretVisibilityGrantPayload{
			AssetID:  asset.ID,
			PlayerID: by.Player,
		})
	}
	if destroyed {
		emitAssetDestruction(ctx, q, manager, asset, by.ChosenBy)
	}
}

// emitAssetDestruction broadcasts asset.destroyed and writes the matching
// system post. Shared by breakAsset's two destroy paths so both reach clients
// and the action log identically.
//
// actorID is who broke it: the destruction logs at breakSeverity, so a blank
// asset destroyed by another player (which has no marginalia.torn post to carry
// the marker) still reaches its owner as Important.
func emitAssetDestruction(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset *dbgen.Asset,
	actorID int64,
) {
	broadcastEvent(ctx, manager, asset.GameID, model.EventAssetDestroyed, assetDestroyedPayload(ctx, q, asset.ID))
	if game, gerr := q.GetGameByID(ctx, asset.GameID); gerr == nil {
		emitAssetDestroyedAt(ctx, q, manager, asset.GameID, *asset, logRow(game), breakSeverity(asset.OwnerID, actorID))
	}
}

// assetIsBlank reports whether an asset carries no marginalia rows at all —
// not "no *intact* rows". Marginalia are append-only (tearing only flips
// is_torn, there is no DELETE anywhere), so blankness is fixed at creation:
// an asset that ever had a note can never become blank, and an asset whose
// notes are all torn is already destroyed. Breaking a blank asset destroys it
// outright (breakAsset with m == nil).
func assetIsBlank(ctx context.Context, q *dbgen.Queries, assetID int64) (bool, error) {
	n, err := q.CountMarginalia(ctx, assetID)
	if err != nil {
		return false, err
	}
	return n == 0, nil
}

// assetIsBreakable reports whether a live asset can absorb a break: it either
// has an intact marginalia to tear, or it is blank and the break destroys it
// outright (breakAsset with m == nil). Only an all-torn-but-alive asset is
// unbreakable, and no such asset exists in a live game — the last tear always
// destroys. Callers must have already excluded destroyed assets.
//
// This is the eligibility counterpart to resolveBreakTarget: forfeit hatches and
// soft-lock guards refuse to discharge a pick while any eligible target remains,
// so the two must agree on what "eligible" means or a plan can wedge.
func assetIsBreakable(ctx context.Context, q *dbgen.Queries, assetID int64) (bool, error) {
	blank, err := assetIsBlank(ctx, q, assetID)
	if err != nil {
		return false, err
	}
	if blank {
		return true, nil // nothing to tear: breaking destroys it
	}
	intact, err := q.CountIntactMarginalia(ctx, assetID)
	if err != nil {
		return false, err
	}
	return intact > 0, nil
}

// tornMarginaliaID is what a break route echoes as marginalia_id: 0 for a blank
// asset, where nothing was torn.
func tornMarginaliaID(m *dbgen.Marginalium) int64 {
	if m == nil {
		return 0
	}
	return m.ID
}

// lockAsset holds one asset until the transaction ends (LockAssetsByIDs) and returns it as
// it stands under the lock, for a move that checks an asset and then changes it. A missing
// one answers 404 with notFound.
func lockAsset(ctx context.Context, q *dbgen.Queries, id int64, notFound string) (dbgen.Asset, error) {
	rows, err := q.LockAssetsByIDs(ctx, []int64{id})
	if err != nil {
		return dbgen.Asset{}, lookupErr(ctx, err, http.StatusNotFound, notFound)
	}
	if len(rows) == 0 {
		return dbgen.Asset{}, httpErr(http.StatusNotFound, notFound)
	}
	return rows[0], nil
}

// resolveBreakTarget turns a request's optional marginalia id into the argument
// breakAsset wants. marginaliaID == 0 means "none named", which is legal only
// against a blank asset — the break then destroys it outright and nil is
// returned. Naming a marginalia that belongs to another asset, or is already
// torn, is rejected; so is omitting one on an asset that has notes to tear.
//
// Every route that lets a player choose a break target should resolve through
// this, so the "blank ⇒ destroy" rule is stated once rather than re-derived per
// plan.
func resolveBreakTarget(
	ctx context.Context, q *dbgen.Queries, asset *dbgen.Asset, marginaliaID int64,
) (*dbgen.Marginalium, error) {
	if marginaliaID == 0 {
		blank, err := assetIsBlank(ctx, q, asset.ID)
		if err != nil {
			return nil, failedErr(ctx, "could not inspect the asset's marginalia", err)
		}
		if !blank {
			return nil, httpErr(http.StatusBadRequest, "marginalia_id is required")
		}
		return nil, nil
	}
	m, err := q.GetMarginaliaByID(ctx, marginaliaID)
	if err != nil {
		return nil, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
	}
	if m.AssetID != asset.ID {
		return nil, httpErr(http.StatusBadRequest, "marginalia does not belong to the specified asset")
	}
	if m.IsTorn {
		return nil, httpErr(http.StatusConflict, "marginalia is already torn")
	}
	return &m, nil
}

// materializeDraftPeer turns a draft peer into a real asset in ownerID's
// retinue: the `assets` row, its first marginalia, the asset.created broadcast
// and the action-log post, in that order.
//
// This is the single crossing from "exists in the fiction" to "exists in a
// retinue" for both plans that introduce unowned peers (see game.DraftPeer and
// adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D8: the two share this materializer,
// not their lifecycles — when a draft arrives, who may claim it, and what
// becomes of an unclaimed one stay per-plan policies).
//
// It routes through createAssetWithFirstMarginalia, so a materialized peer
// always carries at least one marginalia; draft.Marginalia must be non-empty by
// the time it gets here. The caller supplies its own q so it can run inside an
// existing transaction — worth doing, since the plan's record of the arrival
// belongs in the same commit as the asset — and adds whatever plan-specific log
// line the moment deserves on top of the generic asset.created post. Called that
// way, pass the transaction's held manager (deps.InTx's tx.Manager): the post rides
// the transaction and the asset.created broadcast waits for its commit.
func materializeDraftPeer(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	draft game.DraftPeer,
	ownerID int64,
	creditedTo breaker,
) (dbgen.Asset, []dbgen.Marginalium, error) {
	if strings.TrimSpace(draft.Marginalia) == "" {
		return dbgen.Asset{}, nil, errors.New("a peer needs one marginalia before they arrive")
	}
	asset, marginalia, err := createAssetWithFirstMarginalia(ctx, q, dbgen.CreateAssetParams{
		GameID:    gameID,
		OwnerID:   ownerID,
		CreatorID: draft.CreatorID,
		AssetType: model.AssetPeer,
		Name:      draft.Name,
	}, strings.TrimSpace(draft.Marginalia))
	if err != nil {
		return dbgen.Asset{}, nil, err
	}
	broadcastEvent(ctx, manager, gameID, model.EventAssetCreated, model.AssetPayload{
		Asset: assetWithMarginalia{Asset: asset, Marginalia: marginalia},
	})
	if g, gErr := q.GetGameByID(ctx, gameID); gErr == nil {
		EmitAssetCreatedBy(ctx, q, manager, gameID, asset, marginalia, logRow(g), creditedTo)
	}
	return asset, marginalia, nil
}

// grantSecretsOnTakeWrites gives newOwnerID visibility on every secret of an
// asset, per the rules: "if you take or break an asset, you can look on its
// underside to learn any secrets it might be holding" (SECRETS_RULES.md). The
// grant is idempotent (a no-op if already visible). Every change of hands calls
// it, through takeLockedAssetWrites (db/transfer_asset_grant_test.go fails a
// function that transfers without it), and announces it with announceTake.
func grantSecretsOnTakeWrites(ctx context.Context, q *dbgen.Queries, assetID, newOwnerID int64) {
	_ = q.GrantSecretVisibilityForAsset(ctx, dbgen.GrantSecretVisibilityForAssetParams{
		AssetID:  assetID,
		PlayerID: newOwnerID,
	})
}

// announceSecretGrant broadcasts that a player may now read an asset's secrets (the
// event carries the ids, never the text).
func announceSecretGrant(ctx context.Context, manager *hub.Manager, gameID, assetID, playerID int64) {
	broadcastEvent(ctx, manager, gameID, model.EventSecretVisibilityGrant, model.SecretVisibilityGrantPayload{
		AssetID:  assetID,
		PlayerID: playerID,
	})
}

// takeAssetEffect performs the canonical "a player takes ownership of an asset"
// effect: transfer ownership, grant the new owner visibility on the asset's
// secrets, and broadcast both asset.taken (with the refreshed asset) and the
// secret-visibility grant. Returns the refreshed asset so callers can use its
// post-transfer fields. This is the single source of truth for an asset changing
// hands through the standard asset.taken event; callers add their own
// context-specific chat-log line. A route that takes inside its own transaction
// calls takeAssetWrites and announceTake instead. A take by the asset's own owner
// moves nothing and announces nothing (takeLockedAssetWrites).
func takeAssetEffect(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager,
	gameID, assetID, oldOwnerID, newOwnerID int64,
) (dbgen.Asset, error) {
	updated, moved, err := takeAssetWrites(ctx, q, assetID, newOwnerID)
	if err != nil {
		return dbgen.Asset{}, err
	}
	if moved {
		announceTake(ctx, manager, gameID, assetID, updated, oldOwnerID, newOwnerID)
	}
	return updated, nil
}

// takeAssetWrites is takeAssetEffect's database half: the transfer and the new
// owner's secret visibility, nothing sent to a client. A route that takes inside a
// transaction calls this through the transaction's queries and, if moved, announceTake
// after the commit.
//
// It locks the asset (LockAssetsByIDs) and transfers the row as it stands. A caller
// that already holds the lock uses takeLockedAssetWrites.
func takeAssetWrites(
	ctx context.Context, q *dbgen.Queries, assetID, newOwnerID int64,
) (updated dbgen.Asset, moved bool, err error) {
	rows, err := q.LockAssetsByIDs(ctx, []int64{assetID})
	if err != nil {
		return dbgen.Asset{}, false, err
	}
	if len(rows) == 0 {
		return dbgen.Asset{}, false, fmt.Errorf("asset %d does not exist", assetID)
	}
	return takeLockedAssetWrites(ctx, q, rows[0], newOwnerID)
}

// takeLockedAssetWrites is takeAssetWrites for a caller whose transaction already holds
// the asset's lock (LockAssetsByIDs): asset is the row as it stands under it. It returns
// the row as transferred, and whether it moved.
//
// Where newOwnerID already owns it (a Make Demands keep_assets winner keeping their
// own asset), nothing happens and the row comes back unchanged, moved=false: a
// transfer would strip a main character of that, and the asset is not newly theirs,
// so there is no news and no secret to learn either.
func takeLockedAssetWrites(
	ctx context.Context, q *dbgen.Queries, asset dbgen.Asset, newOwnerID int64,
) (dbgen.Asset, bool, error) {
	// A destroyed asset is gone from play; it must never change hands. Plans
	// re-check their targets when they resolve (plan_reaim.go), so reaching this
	// means a target died mid-resolution — refuse rather than hand over a husk.
	if asset.IsDestroyed {
		return dbgen.Asset{}, false, fmt.Errorf("asset %d is destroyed and cannot be taken", asset.ID)
	}
	if asset.OwnerID == newOwnerID {
		return asset, false, nil
	}
	if err := q.TransferAsset(ctx, dbgen.TransferAssetParams{
		ID:      asset.ID,
		OwnerID: newOwnerID,
	}); err != nil {
		return dbgen.Asset{}, false, err
	}
	// Newly in the new owner's retinue: news to everyone, the new owner included
	// even when their own Ready resolved the take (asset_news.go, WHOSE CHANGE).
	if err := recordAssetNews(ctx, q, asset.ID, newsArrived, nil, nil); err != nil {
		return dbgen.Asset{}, false, err
	}
	// TransferAsset sets these two and nothing else, so the row needs no second read.
	asset.OwnerID, asset.IsMainCharacter = newOwnerID, false
	grantSecretsOnTakeWrites(ctx, q, asset.ID, newOwnerID)
	return asset, true, nil
}

// announceTake is takeAssetEffect's other half: asset.taken, then the secret-visibility
// grant.
func announceTake(
	ctx context.Context, manager *hub.Manager, gameID, assetID int64, updated dbgen.Asset, oldOwnerID, newOwnerID int64,
) {
	broadcastEvent(ctx, manager, gameID, model.EventAssetTaken, model.AssetTakenPayload{
		Asset:      updated,
		OldOwnerID: oldOwnerID,
		NewOwnerID: newOwnerID,
	})
	announceSecretGrant(ctx, manager, gameID, assetID, newOwnerID)
}

// assetDestroyedPayload builds the asset.destroyed payload, re-reading the row
// the destroy just stamped so the event carries the server's destroyed_at. If
// the read fails the id still goes out and clients fall back to their clock.
func assetDestroyedPayload(ctx context.Context, q *dbgen.Queries, assetID int64) model.AssetDestroyedPayload {
	p := model.AssetDestroyedPayload{AssetID: assetID}
	if a, err := q.GetAssetByID(ctx, assetID); err == nil && a.DestroyedAt.Valid {
		t := a.DestroyedAt.Time
		p.DestroyedAt = &t
	}
	return p
}
