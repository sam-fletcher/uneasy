package handler

import (
	"context"
	"fmt"
	"strings"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// liaiseChoiceApplier applies one player's Things We Share choice inside the
// reveal's transaction (q is on it): it writes rows only, and queues every event and
// log line on post, to be said once both choices are applied (and sent after the
// commit). Every option targets the PARTNER's
// asset (validated at submission in clValidateShareTarget).
type liaiseChoiceApplier func(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error

var liaiseChoiceAppliers = map[string]liaiseChoiceApplier{
	liaiseChoiceLookAtSecret:    applyLookAtSecret,
	liaiseChoiceBreakPeer:       applyBreakPeer,
	liaiseChoiceLeveragePartner: applyLeveragePartner,
	liaiseChoiceTakeGift:        applyTakeGift,
	liaiseChoiceUpdatePeer:      applyUpdatePeer,
}

// clApplyShareChoices applies the mechanical effects of both players' choices
// after both have submitted, in the caller's transaction. What each owes the table
// is queued on post.
//
// The picks apply in the order they were sent, so every asset one of them writes (or
// whose note it writes) is locked first, in id order (LockAssetsByIDs): two effects
// locking as they went could deadlock against a move locking the same two by id.
func clApplyShareChoices(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choices []dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	var written []int64
	for _, choice := range choices {
		// Looking at secrets writes no asset.
		if choice.TargetAssetID != nil && choice.Choice != liaiseChoiceLookAtSecret {
			written = append(written, *choice.TargetAssetID)
		}
	}
	if len(written) > 0 {
		if _, err := q.LockAssetsByIDs(ctx, written); err != nil {
			return fmt.Errorf("lock the liaison's targets: %w", err)
		}
	}
	for _, choice := range choices {
		applier, ok := liaiseChoiceAppliers[choice.Choice]
		if !ok {
			continue
		}
		if err := applier(ctx, q, plan, choice, post); err != nil {
			return err
		}
	}
	return nil
}

func applyLookAtSecret(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	if choice.TargetAssetID == nil {
		return nil
	}
	targetID := *choice.TargetAssetID
	if err := q.GrantSecretVisibilityForAsset(ctx, dbgen.GrantSecretVisibilityForAssetParams{
		AssetID:  targetID,
		PlayerID: choice.PlayerID,
	}); err != nil {
		return fmt.Errorf("could not grant secret visibility: %w", err)
	}
	planCopy := *plan
	post.add(func(ctx context.Context, deps *PlanDeps) {
		announceSecretGrant(ctx, deps.Manager, planCopy.GameID, targetID, choice.PlayerID)
		clLog(ctx, deps, &planCopy, model.SeverityDefault, fmt.Sprintf("%s looked at the secrets of %s.",
			demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), clAssetName(ctx, deps, choice.TargetAssetID)))
	})
	return nil
}

// applyUpdatePeer rewrites one marginalia on the partner's chosen peer with
// the actor-authored replacement text (recorded on the choice). "Updating" an
// asset means editing one of its marginalia — tearing is reserved for break.
// If the peer was destroyed, or the chosen marginalia was torn, before
// resolution (e.g. broken in another plan), there is nothing to update: log a
// no-op rather than implying a change.
func applyUpdatePeer(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	planCopy := *plan
	// noop logs that nothing changed, and why. A peer is named once it has been loaded;
	// with no target recorded there is none to name. The note can already be torn while
	// the peer lives (both players may aim at the same peer), which the log says apart
	// from a peer that is gone.
	noop := func(peer *dbgen.Asset, why string) {
		post.add(func(ctx context.Context, deps *PlanDeps) {
			which := "their partner's peer"
			if peer != nil {
				which += " " + assetMark(peer.ID, peer.Name)
			}
			clLog(ctx, deps, &planCopy, model.SeverityTrace, fmt.Sprintf(
				"%s could not update %s — %s.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), which, why))
		})
	}
	const gone = "it no longer exists"

	if choice.TargetAssetID == nil || choice.TargetMarginaliaID == nil || choice.UpdateText == nil {
		noop(nil, gone)
		return nil
	}
	asset, err := q.GetAssetByID(ctx, *choice.TargetAssetID)
	if err != nil {
		return fmt.Errorf("update_peer: target asset not found: %w", err)
	}
	if asset.IsDestroyed {
		noop(&asset, gone)
		return nil
	}
	m, err := q.GetMarginaliaByID(ctx, *choice.TargetMarginaliaID)
	if err != nil {
		return fmt.Errorf("update_peer: marginalia not found: %w", err)
	}
	if m.IsTorn {
		noop(&asset, "that note was already torn")
		return nil
	}

	newText := strings.TrimSpace(*choice.UpdateText)
	if newText == "" {
		noop(&asset, gone)
		return nil
	}
	updated, err := q.UpdateMarginaliaText(ctx, dbgen.UpdateMarginaliaTextParams{
		ID:   m.ID,
		Text: newText,
	})
	if err != nil {
		return fmt.Errorf("could not update partner's peer marginalia: %w", err)
	}
	m = updated
	post.add(func(ctx context.Context, deps *PlanDeps) {
		broadcastEvent(ctx, deps.Manager, planCopy.GameID, model.EventMarginaliaUpdated, model.MarginaliaPayload{
			AssetID:    asset.ID,
			Marginalia: m,
		})
		clLog(
			ctx,
			deps,
			&planCopy,
			model.SeverityDefault,
			fmt.Sprintf("%s rewrote a marginalia on their partner's peer %s.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), assetMark(asset.ID, asset.Name)),
		)
	})
	return nil
}

// applyBreakPeer tears the breaker's chosen marginalia on the partner's chosen
// peer (auto-destroy if it was the last) via the canonical break helper's writes
// half, on the lock clApplyShareChoices took; the announcement and the log line
// follow the commit. The target asset +
// marginalia were validated at submission time.
func applyBreakPeer(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	if choice.TargetAssetID == nil || choice.TargetMarginaliaID == nil {
		return nil
	}
	planCopy := *plan
	asset, err := q.GetAssetByID(ctx, *choice.TargetAssetID)
	if err != nil {
		return fmt.Errorf("break_peer: target asset not found: %w", err)
	}
	if asset.IsDestroyed {
		// The chosen peer was destroyed before resolution (e.g. broken in
		// another plan). Nothing left to tear — log a no-op.
		post.add(func(ctx context.Context, deps *PlanDeps) {
			clLog(ctx, deps, &planCopy, model.SeverityTrace, fmt.Sprintf(
				"%s could not break their partner's peer %s — it was already destroyed.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), assetMark(asset.ID, asset.Name)))
		})
		return nil
	}
	m, err := q.GetMarginaliaByID(ctx, *choice.TargetMarginaliaID)
	if err != nil {
		return fmt.Errorf("break_peer: marginalia not found: %w", err)
	}
	if m.IsTorn {
		return nil // Already torn (e.g. both players targeted the same one).
	}
	// When a Make Demands stand-in drives the preparer's seat, the break is the
	// preparer's in the story and the stand-in's choice (see breaker). The seat comes
	// from the stored choice, not from who clicked, so this does not use breakerFor.
	by := ownBreak(choice.PlayerID)
	winner, err := demandedSeat(ctx, q, plan, choice.PlayerID)
	if err != nil {
		return fmt.Errorf("break_peer: who made the choice: %w", err)
	}
	if winner != 0 {
		by = breaker{Player: choice.PlayerID, ChosenBy: winner}
	}
	destroyed, err := breakLockedAssetWrites(ctx, q, &asset, &m, by)
	if err != nil {
		return fmt.Errorf("could not break partner's peer: %w", err)
	}
	post.add(func(ctx context.Context, deps *PlanDeps) {
		announceBreak(ctx, deps.Q, deps.Manager, &asset, &m, by, destroyed)
		clLog(ctx, deps, &planCopy, model.SeverityImportant, fmt.Sprintf("%s %s their partner's peer %s.%s",
			breakerActor(ctx, deps.Q, by), breakVerb(destroyed), assetMark(asset.ID, asset.Name),
			brokenAssetDetail(ctx, deps.Q, asset.OwnerID, &m, destroyed)))
	})
	return nil
}

func applyLeveragePartner(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	if choice.TargetAssetID != nil {
		if err := q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{
			ID:          *choice.TargetAssetID,
			IsLeveraged: true,
		}); err != nil {
			return fmt.Errorf("could not leverage partner asset: %w", err)
		}
	}
	// Bank a die for a future roll. The die rolls a random face at resolution
	// time like any other die — banked dice do not carry a pre-determined face.
	if _, err := q.CreateBankedDie(ctx, dbgen.CreateBankedDieParams{
		GameID:   plan.GameID,
		PlayerID: choice.PlayerID,
		Source:   "liaise",
	}); err != nil {
		return fmt.Errorf("could not bank die: %w", err)
	}
	planCopy := *plan
	post.add(func(ctx context.Context, deps *PlanDeps) {
		if choice.TargetAssetID != nil {
			broadcastEvent(ctx, deps.Manager, planCopy.GameID, model.EventAssetLeveraged, model.AssetIDPayload{
				AssetID:  *choice.TargetAssetID,
				PlayerID: choice.PlayerID,
			})
		}
		clLog(
			ctx,
			deps,
			&planCopy,
			model.SeverityDefault,
			fmt.Sprintf("%s leveraged %s and banked a die for a future roll.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), clAssetName(ctx, deps, choice.TargetAssetID)),
		)
	})
	return nil
}

// applyTakeGift transfers the partner-owned target asset to the chooser.
// Consent is social; the server transfers ownership.
//
// When the chooser is the plan's own preparer, a resolved Make Demands
// keep_assets winner intercepts the gift (the plan's spoils flow to the
// demander instead). The partner's own take from the preparer is left
// untouched — only the preparer's gains are the demand's to claim (see
// AssetRecipientForPlan's preparer-scoped contract).
func applyTakeGift(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	choice dbgen.ListLiaiseChoicesByPlanRow,
	post *afterWrites,
) error {
	if choice.TargetAssetID == nil {
		return nil
	}
	targetID := *choice.TargetAssetID
	planCopy := *plan
	asset, err := q.GetAssetByID(ctx, targetID)
	if err != nil {
		return fmt.Errorf("take_gift: target asset not found: %w", err)
	}
	if asset.IsDestroyed {
		// The gift was destroyed before resolution (e.g. broken in another plan).
		// takeAssetWrites refuses a destroyed asset, and with the second pick now one
		// transaction that refusal would roll the whole reveal back on every retry and
		// strand the liaison. Nothing to take: log a no-op, as break and update do.
		post.add(func(ctx context.Context, deps *PlanDeps) {
			clLog(ctx, deps, &planCopy, model.SeverityTrace, fmt.Sprintf(
				"%s could not take %s from their partner — it was already destroyed.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), assetMark(asset.ID, asset.Name)))
		})
		return nil
	}
	recipient := choice.PlayerID
	if choice.PlayerID == plan.PreparerID {
		if recipient, err = AssetRecipientForPlan(ctx, q, plan); err != nil {
			return fmt.Errorf("take_gift: resolve asset recipient: %w", err)
		}
	}
	oldOwner := asset.OwnerID
	updated, moved, err := takeAssetWrites(ctx, q, targetID, recipient)
	if err != nil {
		return fmt.Errorf("could not transfer gift asset: %w", err)
	}
	post.add(func(ctx context.Context, deps *PlanDeps) {
		if moved {
			announceTake(ctx, deps.Manager, planCopy.GameID, targetID, updated, oldOwner, recipient)
		}
		if !moved && recipient != choice.PlayerID {
			// The keep-assets winner is the partner the gift came from: it stays theirs,
			// whoever picked it.
			clLog(ctx, deps, &planCopy, model.SeverityImportant, fmt.Sprintf("%s keeps %s, under their demand.",
				playerDisplayName(ctx, deps.Q, recipient), assetMark(asset.ID, asset.Name)))
		} else if recipient == choice.PlayerID {
			clLog(ctx, deps, &planCopy, model.SeverityImportant, fmt.Sprintf("%s took %s from their partner as a gift.",
				demandActor(ctx, deps.Q, &planCopy, choice.PlayerID), assetMark(asset.ID, asset.Name)))
		} else if standIn := demandedSeatShown(ctx, deps.Q, &planCopy, choice.PlayerID); standIn != 0 {
			// The perform-steps winner made the take in the preparer's seat, and the gift
			// went to a keep-assets winner. Name both players; "their" would be ambiguous.
			line := fmt.Sprintf("%s took %s as a gift", demandActor(ctx, deps.Q, &planCopy, choice.PlayerID),
				assetMark(asset.ID, asset.Name))
			if recipient == standIn {
				line += fmt.Sprintf("; it went to %s.", playerDisplayName(ctx, deps.Q, recipient))
			} else {
				line += fmt.Sprintf("; it went to %s under %s's demand.",
					playerDisplayName(ctx, deps.Q, recipient), playerDisplayName(ctx, deps.Q, recipient))
			}
			clLog(ctx, deps, &planCopy, model.SeverityImportant, line)
		} else {
			// Only a keep_assets demand winner is involved: they intercepted the gift.
			clLog(ctx, deps, &planCopy, model.SeverityImportant, fmt.Sprintf(
				"%s's liaison yielded %s as a gift — seized by %s under their demand.",
				playerDisplayName(ctx, deps.Q, choice.PlayerID), assetMark(asset.ID, asset.Name),
				playerDisplayName(ctx, deps.Q, recipient)))
		}
	})
	return nil
}

// clAssetName resolves an asset id to its name for log bodies; the
// fallbackAssetName placeholder on a nil id or any failure so the log line
// still reads cleanly.
func clAssetName(ctx context.Context, deps *PlanDeps, assetID *int64) string {
	if assetID == nil {
		return fallbackAssetName
	}
	return assetDisplayName(ctx, deps.Q, *assetID)
}

// clLog emits a Clandestinely Liaise action-log entry anchored to the plan row.
func clLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	planID := plan.ID
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.clandestinely_liaise",
		severity, body, plan.RowNumber, &planID, nil,
		map[string]any{"plan_id": plan.ID})
}
