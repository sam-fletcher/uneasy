package handler

// handler/plan_make_war_terms.go — what peace terms ask of each player: checking an
// offer's prices against the board, carrying them out at the peace, and the lines that say
// it (RULINGS, Make War, "Peace is one price per player"; DECISIONS,
// "Peace talks"). The talks themselves are in plan_make_war_peace.go; reading a stored
// offer, which the war views do too, is wars_offers.go.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── Checking prices ──────────────────────────────────────────────────────────

// The refusals of a price that would leave its payer something to pick after the peace.
// No screen makes that pick yet, so no offer may ask for it.
const (
	mwNoLeverageMsg = "peace terms can't ask a player to leverage assets yet: " +
		"ask for nothing, a break with the marginalia named, or a gift"
	mwNameMarginaliaMsg = "name the marginalia to tear on each asset to be broken: " +
		"peace terms can't leave it to the owner yet"
)

// mwPaid is one thing a player pays under peace terms: a marginalia torn on an asset, or
// an asset given to another player.
type mwPaid struct {
	payer int64
	asset dbgen.Asset
	note  *dbgen.Marginalium // torn; nil for a gift
	to    int64              // who is given the asset
}

// mwPriceAssetIDs is every asset the prices name.
func mwPriceAssetIDs(prices []gamepkg.PeacePrice) []int64 {
	var ids []int64
	for _, p := range prices {
		if p.Kind == gamepkg.PeacePriceGive {
			ids = append(ids, p.AssetID)
		}
		for _, b := range p.Breaks {
			ids = append(ids, b.AssetID)
		}
	}
	return sortedSet(ids)
}

// mwResolvePrices checks prices against the war's active players and assets, the rows of
// the assets they name, and lists what paying them does. Every refusal is an *httpError
// that says what is wrong; nothing is written. The offer, a suggestion, the final offer
// and the peace itself all read the rules here.
func mwResolvePrices(
	ctx context.Context, q *dbgen.Queries, active []int64, prices []gamepkg.PeacePrice, assets []dbgen.Asset,
) ([]mwPaid, error) {
	byID := make(map[int64]dbgen.Asset, len(assets))
	for _, a := range assets {
		byID[a.ID] = a
	}
	// The payer's own asset, still in play.
	owned := func(payer, assetID int64) (dbgen.Asset, error) {
		a, ok := byID[assetID]
		switch {
		case !ok:
			return a, httpErr(http.StatusNotFound, "asset not found: reload the page and choose again")
		case a.OwnerID != payer:
			return a, httpErr(http.StatusConflict,
				"a player can only be asked to pay with their own assets: reload the page and choose again")
		case a.IsDestroyed:
			return a, httpErr(http.StatusConflict, "that asset is destroyed: reload the page and choose another")
		}
		return a, nil
	}
	var paid []mwPaid
	priced := map[int64]bool{}
	for _, p := range prices {
		if priced[p.PlayerID] {
			return nil, httpErr(http.StatusBadRequest, "give each player one price")
		}
		priced[p.PlayerID] = true
		switch p.Kind {
		case gamepkg.PeacePriceNothing:
			continue
		case gamepkg.PeacePriceLeverage:
			return nil, httpErr(http.StatusConflict, mwNoLeverageMsg)
		case gamepkg.PeacePriceBreak, gamepkg.PeacePriceGive:
		default:
			return nil, httpErr(http.StatusBadRequest, "a price is nothing, a break or a gift")
		}
		if !slices.Contains(active, p.PlayerID) {
			return nil, httpErr(http.StatusConflict,
				"only a player still fighting this war can be asked to pay: reload the page")
		}
		if p.Kind == gamepkg.PeacePriceGive {
			if p.ToPlayerID == p.PlayerID || !slices.Contains(active, p.ToPlayerID) {
				return nil, httpErr(http.StatusConflict,
					"an asset can only be given to another player still fighting this war")
			}
			a, err := owned(p.PlayerID, p.AssetID)
			if err != nil {
				return nil, err
			}
			paid = append(paid, mwPaid{payer: p.PlayerID, asset: a, to: p.ToPlayerID})
			continue
		}
		torn, err := mwResolveBreaks(ctx, q, p, owned)
		if err != nil {
			return nil, err
		}
		paid = append(paid, torn...)
	}
	return paid, nil
}

// mwResolveBreaks checks one player's break price: a marginalia named on each asset, theirs
// and not yet torn. owned is mwResolvePrices' check of the asset.
func mwResolveBreaks(
	ctx context.Context, q *dbgen.Queries, p gamepkg.PeacePrice,
	owned func(payer, assetID int64) (dbgen.Asset, error),
) ([]mwPaid, error) {
	if len(p.Breaks) == 0 {
		return nil, httpErr(http.StatusBadRequest, "choose at least one asset to be broken")
	}
	var paid []mwPaid
	broken := map[int64]bool{}
	for _, b := range p.Breaks {
		if broken[b.AssetID] {
			return nil, httpErr(http.StatusBadRequest, "break each asset once")
		}
		broken[b.AssetID] = true
		if b.MarginaliaID == 0 {
			return nil, httpErr(http.StatusConflict, mwNameMarginaliaMsg)
		}
		a, err := owned(p.PlayerID, b.AssetID)
		if err != nil {
			return nil, err
		}
		note, err := q.GetMarginaliaByID(ctx, b.MarginaliaID)
		if err != nil {
			return nil, lookupErr(ctx, err, http.StatusNotFound, msgMarginaliaNotFound)
		}
		if note.AssetID != a.ID {
			return nil, httpErr(http.StatusNotFound, msgMarginaliaNotFound)
		}
		if note.IsTorn {
			return nil, httpErr(http.StatusConflict, msgMarginaliaTorn+": reload the page and choose another")
		}
		paid = append(paid, mwPaid{payer: p.PlayerID, asset: a, note: &note})
	}
	return paid, nil
}

// mwCheckOffer checks the prices of an offer or a suggestion and returns them as stored.
func mwCheckOffer(
	ctx context.Context, q *dbgen.Queries, active []int64, prices []gamepkg.PeacePrice,
) ([]byte, error) {
	var assets []dbgen.Asset
	if ids := mwPriceAssetIDs(prices); len(ids) > 0 {
		var err error
		if assets, err = q.ListAssetsByIDs(ctx, ids); err != nil {
			return nil, failedErr(ctx, "could not load assets", err)
		}
	}
	if _, err := mwResolvePrices(ctx, q, active, prices, assets); err != nil {
		return nil, err
	}
	stored, err := json.Marshal(gamepkg.CanonicalPrices(prices))
	if err != nil {
		return nil, failedErr(ctx, "could not store the terms", err)
	}
	return stored, nil
}

// ── Peace ────────────────────────────────────────────────────────────────────

// mwCannotCarryOutMsg refuses the yes that would have made peace when a price can no
// longer be paid. Nothing in the game should bring this about, so it is logged.
const mwCannotCarryOutMsg = "these terms can't be carried out as they stand, so nothing has changed: " +
	"refuse them, or their proposer can withdraw them"

// mwAgreePeace is the yes that completes the talks: the offer on the table becomes a
// treaty, the war ends, everything it names is paid, and only then is a player left with
// nothing taken out of their other wars (RULINGS, Make War). The only place an offer is
// accepted. deps is the move's transaction, which holds every war's lock; the treaty
// itself is sent after the commit (broadcastTreaty).
//
// AcceptPeaceProposal draws the rev that lights the Laws tab's "new" dot (migration
// 061). Without the rev there is no treaty. It returns pgx.ErrNoRows when the offer is no
// longer open, before it ends the war or says anything.
func mwAgreePeace(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, game dbgen.Game,
	war dbgen.War, prop dbgen.WarPeaceProposal, offer mwOffer,
) error {
	q := deps.Q
	// Work out everything that is paid from the board as it stands before the peace, under
	// the assets' locks, so the order the prices are paid in changes nothing.
	var assets []dbgen.Asset
	if ids := mwPriceAssetIDs(offer.Prices); len(ids) > 0 {
		var err error
		if assets, err = q.LockAssetsByIDs(ctx, ids); err != nil {
			return failedErr(ctx, "could not load assets", err)
		}
	}
	active, err := mwActiveInWar(ctx, q, war.ID)
	if err != nil {
		return failedErr(ctx, "could not load war participants", err)
	}
	paid, err := mwResolvePrices(ctx, q, active, offer.Prices, assets)
	if refusal, ok := errors.AsType[*httpError](err); ok && refusal.Status/100 == 4 {
		loggerFromContext(ctx).ErrorContext(ctx, "peace terms can't be carried out",
			"proposal_id", prop.ID, "war_id", war.ID, "reason", refusal.Msg)
		return httpErr(http.StatusConflict, mwCannotCarryOutMsg)
	}
	if err != nil {
		return err
	}

	if _, err := q.AcceptPeaceProposal(ctx, prop.ID); err != nil {
		return err
	}
	// The war ends before anyone is looked at for having nothing: a player emptied by
	// these terms surrenders every war still on, and this one is over.
	if err := q.EndWar(ctx, dbgen.EndWarParams{
		ID:         war.ID,
		EndReason:  new(gamepkg.WarEndPeace),
		EndedAtRow: &game.CurrentRow,
	}); err != nil {
		return failedErr(ctx, "could not agree the peace", err)
	}
	broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarEnded, model.WarEndedPayload{
		WarID: war.ID, Reason: gamepkg.WarEndPeace, RowNumber: game.CurrentRow,
	})
	// Peace terms are public record: the closing line quotes the words agreed, in curly
	// marks (curlyQuote). What is paid follows, a line each.
	mwLog(ctx, deps, plan, game, model.SeverityImportant, fmt.Sprintf(
		"All active participants agreed to peace terms: %s — the war is over.", curlyQuote(offer.Terms)))

	var payers []int64
	for _, p := range paid {
		if err := mwPay(ctx, deps, game, p); err != nil {
			return failedErr(ctx, "could not carry out the peace terms", err)
		}
		payers = append(payers, p.payer)
	}
	for _, payer := range sortedSet(payers) {
		if err := mwWithdrawEmptied(ctx, deps, plan, game, payer); err != nil {
			return failedErr(ctx, "could not carry out the peace terms", err)
		}
	}
	return nil
}

// mwPay does one thing peace terms ask, with the same effects as a take or a tear anywhere
// else, and the same log lines but for a gift, which is logged as given, not taken. The
// caller holds the asset's lock. The asset's owner is the one breaking it, so nobody else
// learns its secrets; a gift hands them over, as every change of owner does.
func mwPay(ctx context.Context, deps *PlanDeps, game dbgen.Game, p mwPaid) error {
	q := deps.Q
	if p.note == nil {
		taken, _, err := takeLockedAssetWrites(ctx, q, p.asset, p.to)
		if err != nil {
			return err
		}
		announceTake(ctx, deps.Manager, game.ID, p.asset.ID, taken, p.payer, p.to)
		// p.asset is the row before the move, so the note on a main character is about
		// the giver's.
		EmitAssetGiven(ctx, q, deps.Manager, game.ID, taken, p.payer, p.to, p.asset.IsMainCharacter, logRow(game))
		return nil
	}
	by := ownBreak(p.payer)
	destroyed, err := breakLockedAssetWrites(ctx, q, &p.asset, p.note, by)
	if err != nil {
		return err
	}
	announceBreak(ctx, q, deps.Manager, &p.asset, p.note, by, destroyed)
	EmitMarginaliaTorn(ctx, q, deps.Manager, game.ID, p.asset, *p.note, by, destroyed, logRow(game))
	return nil
}

// mwRefusalBody is the one line a refusal posts: who refused, whether it was the final offer
// that fell (nothing else in the log says one was made), the written terms, and what
// each player would have paid, leaving out those who would have paid nothing, kept so a
// later offer can be made with them in view (DECISIONS, "Peace talks", owner 2027-01-01).
// Names and marginalia are public; an asset's secrets are not said.
func mwRefusalBody(
	ctx context.Context, q *dbgen.Queries, refuser *dbgen.Player, prop dbgen.WarPeaceProposal, offer mwOffer,
) (string, error) {
	var would []string
	for _, p := range offer.Prices {
		name := playerDisplayName(ctx, q, p.PlayerID)
		if p.Kind == gamepkg.PeacePriceGive {
			asset, err := q.GetAssetByID(ctx, p.AssetID)
			if err != nil {
				return "", err
			}
			would = append(would, fmt.Sprintf("%s would have given %s to %s",
				name, assetMark(asset.ID, asset.Name), playerDisplayName(ctx, q, p.ToPlayerID)))
			continue
		}
		var torn []string
		for _, b := range p.Breaks {
			asset, err := q.GetAssetByID(ctx, b.AssetID)
			if err != nil {
				return "", err
			}
			note, err := q.GetMarginaliaByID(ctx, b.MarginaliaID)
			if err != nil {
				return "", err
			}
			torn = append(torn, fmt.Sprintf("%s on %s", curlyQuote(note.Text), assetMark(asset.ID, asset.Name)))
		}
		would = append(would, fmt.Sprintf("%s would have torn %s", name, joinWithAnd(torn)))
	}
	price := ""
	if len(would) > 0 {
		price = " (" + strings.Join(would, "; ") + ")"
	}
	which := "peace terms"
	if prop.Step == gamepkg.PeaceStepFinal {
		which = "final peace terms"
	}
	return fmt.Sprintf("%s refused %s's %s: %s%s — the cost of battle still has to be paid.",
		playerMark(refuser.ID, refuser.DisplayName), playerDisplayName(ctx, q, prop.ProposerID), which,
		curlyQuote(offer.Terms), price), nil
}
