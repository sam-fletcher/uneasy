package handler

// handler/shake_up_effects.go — Mechanical effects for each committed
// Shake-Up spend: take/break an asset, bump a rank, or claim a new title.
// See shake_up.go for the phase's full lifecycle.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// applyShakeUpEffect dispatches the option's mechanical effect.
func applyShakeUpEffect(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
	note *titleNote,
) error {
	if note != nil && spend.OptionKey != gamepkg.ShakeUpOptClaimTitle {
		return httpErr(http.StatusBadRequest, "only a claimed title takes a marginalia to carry it")
	}
	info, err := gamepkg.ShakeUpOption(spend.OptionKey)
	if err != nil {
		return err
	}
	switch spend.OptionKey {
	case gamepkg.ShakeUpOptTakePeer, gamepkg.ShakeUpOptTakeArtifact,
		gamepkg.ShakeUpOptTakeResource, gamepkg.ShakeUpOptTakeHolding:
		return shakeUpTakeAsset(ctx, q, manager, gameID, spend, expectedTakeType(spend.OptionKey), finalCost)
	case gamepkg.ShakeUpOptBreakResource, gamepkg.ShakeUpOptBreakHolding,
		gamepkg.ShakeUpOptBreakPeer, gamepkg.ShakeUpOptBreakArtifact:
		return shakeUpBreakAsset(ctx, q, manager, gameID, spend, expectedBreakType(spend.OptionKey), finalCost)
	case gamepkg.ShakeUpOptBumpEsteem, gamepkg.ShakeUpOptBumpKnowledge, gamepkg.ShakeUpOptBumpPower:
		return shakeUpBumpRank(ctx, q, manager, gameID, spend, info.BumpsTrack, finalCost)
	case gamepkg.ShakeUpOptClaimTitle:
		return shakeUpClaimTitle(ctx, q, manager, gameID, spend, finalCost, note)
	}
	return errors.New("no applier for option")
}

func expectedTakeType(opt string) model.AssetType {
	switch opt {
	case gamepkg.ShakeUpOptTakePeer:
		return model.AssetPeer
	case gamepkg.ShakeUpOptTakeArtifact:
		return model.AssetArtifact
	case gamepkg.ShakeUpOptTakeResource:
		return model.AssetResource
	case gamepkg.ShakeUpOptTakeHolding:
		return model.AssetHolding
	}
	return ""
}

func expectedBreakType(opt string) model.AssetType {
	switch opt {
	case gamepkg.ShakeUpOptBreakResource:
		return model.AssetResource
	case gamepkg.ShakeUpOptBreakHolding:
		return model.AssetHolding
	case gamepkg.ShakeUpOptBreakPeer:
		return model.AssetPeer
	case gamepkg.ShakeUpOptBreakArtifact:
		return model.AssetArtifact
	}
	return ""
}

func shakeUpTakeAsset(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	want model.AssetType,
	finalCost int16,
) error {
	if spend.TargetAssetID == nil {
		return errors.New("target_asset_id required")
	}
	asset, err := q.GetAssetByID(ctx, *spend.TargetAssetID)
	if err != nil {
		return fmt.Errorf("asset not found: %w", err)
	}
	if asset.GameID != gameID {
		return httpErr(http.StatusConflict, "target asset belongs to another game")
	}
	if asset.AssetType != want {
		return httpErr(http.StatusConflict, fmt.Sprintf("target must be a %s asset", want))
	}
	if asset.IsDestroyed {
		return httpErr(http.StatusConflict, "asset is destroyed")
	}
	if asset.OwnerID == spend.PlayerID {
		return httpErr(http.StatusConflict, "cannot take your own asset")
	}
	oldOwner := asset.OwnerID
	if _, err = takeAssetEffect(ctx, q, manager, gameID, asset.ID, oldOwner, spend.PlayerID); err != nil {
		return fmt.Errorf("transfer: %w", err)
	}
	spender := playerDisplayName(ctx, q, spend.PlayerID)
	from := playerDisplayName(ctx, q, oldOwner)
	EmitShakeUpCommitted(
		ctx,
		q,
		manager,
		gameID,
		spend,
		finalCost,
		fmt.Sprintf(
			"%s spent %d token(s) to take %s (%s) from %s",
			spender,
			finalCost,
			assetMark(asset.ID, asset.Name),
			want,
			from,
		),
		map[string]any{"effect": "take", "asset_id": asset.ID, "old_owner_id": oldOwner},
	)
	return nil
}

// validateShakeUpBreakTarget checks an announce-time break target: the asset must
// exist, belong to this game, be the option's asset type and not be destroyed (the
// same checks as a take: shakeUpBreakAsset refuses a spend that fails any of them
// at commit, and at the base cost a spend can only be committed, so one let through
// here would hold the game's single open spend for good); a marginalia
// must be named, exist, belong to the named asset, and still be intact — unless
// the asset is blank, which names no marginalia because there are none, and
// where the break destroys the asset outright (D3). It writes the error response
// and returns false on any failure. The apply step (shakeUpBreakAsset) re-checks
// authoritatively at commit, since the marginalia could be torn by another
// action while the spend is open.
func validateShakeUpBreakTarget(
	ctx context.Context,
	w http.ResponseWriter,
	q *dbgen.Queries,
	gameID int64,
	info gamepkg.ShakeUpOptionInfo,
	targetAssetID, targetMarginaliaID *int64,
) bool {
	if targetAssetID == nil {
		respondErr(w, http.StatusBadRequest, "target_asset_id required for "+info.Key)
		return false
	}
	asset, err := q.GetAssetByID(ctx, *targetAssetID)
	if err != nil {
		respondLookup(ctx, w, err, http.StatusBadRequest, "target asset not found")
		return false
	}
	if asset.GameID != gameID {
		respondErr(w, http.StatusBadRequest, "target asset belongs to another game")
		return false
	}
	if want := expectedBreakType(info.Key); asset.AssetType != want {
		respondErr(w, http.StatusBadRequest, fmt.Sprintf("target must be a %s asset", want))
		return false
	}
	if asset.IsDestroyed {
		respondErr(w, http.StatusConflict, "asset is destroyed")
		return false
	}
	if targetMarginaliaID == nil {
		blank, err := assetIsBlank(ctx, q, *targetAssetID)
		if err != nil {
			respondErr(
				w,
				failedStatus(ctx, "could not inspect the target asset", err),
				"could not inspect the target asset",
			)
			return false
		}
		if !blank {
			respondErr(w, http.StatusBadRequest, "target_marginalia_id required for "+info.Key)
			return false
		}
		return true
	}
	m, err := q.GetMarginaliaByID(ctx, *targetMarginaliaID)
	if err != nil {
		respondLookup(ctx, w, err, http.StatusBadRequest, "target marginalia not found")
		return false
	}
	if m.AssetID != *targetAssetID {
		respondErr(w, http.StatusBadRequest, "marginalia does not belong to the target asset")
		return false
	}
	if m.IsTorn {
		respondErr(w, http.StatusConflict, "marginalia is already torn")
		return false
	}
	return true
}

// validateShakeUpTakeTarget checks an announce-time take target: the asset
// must exist, belong to this game, be the option's asset type, be intact, and
// NOT be owned by the spender (taking your own asset is a meaningless no-op —
// ruling 8). It writes the error response and returns false on any failure.
// shakeUpTakeAsset re-checks ownership authoritatively at commit, since the
// asset could change hands while the spend is open. Caller guarantees
// targetAssetID is non-nil (the option's NeedsAsset check runs first).
func validateShakeUpTakeTarget(
	ctx context.Context,
	w http.ResponseWriter,
	q *dbgen.Queries,
	gameID, spenderID int64,
	want model.AssetType,
	targetAssetID *int64,
) bool {
	asset, err := q.GetAssetByID(ctx, *targetAssetID)
	if err != nil {
		respondLookup(ctx, w, err, http.StatusBadRequest, "target asset not found")
		return false
	}
	if asset.GameID != gameID {
		respondErr(w, http.StatusBadRequest, "target asset belongs to another game")
		return false
	}
	if asset.AssetType != want {
		respondErr(w, http.StatusBadRequest, fmt.Sprintf("target must be a %s asset", want))
		return false
	}
	if asset.IsDestroyed {
		respondErr(w, http.StatusConflict, "asset is destroyed")
		return false
	}
	if asset.OwnerID == spenderID {
		respondErr(w, http.StatusForbidden, "you cannot take your own asset")
		return false
	}
	return true
}

// shakeUpBreakAsset applies a "break a … asset" spend by tearing the single
// marginalia the breaker chose — the canonical break (see breakAsset):
// "tear off one marginalia = breaking an asset; all 4 gone → destroyed". This
// also grants the breaker visibility on the asset's secrets and, via
// EmitMarginaliaTorn, writes the standard marginalia.torn log with its
// "how has it changed?" prompt — none of which the old whole-asset DestroyAsset
// did. The shake_up.committed post still records the token spend for the ledger.
//
// A blank target names no marginalia (the spend's target_marginalia_id is nil):
// there is nothing to tear, so the break destroys the asset outright (D3).
func shakeUpBreakAsset(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	want model.AssetType,
	finalCost int16,
) error {
	if spend.TargetAssetID == nil {
		return errors.New("target_asset_id required")
	}
	asset, err := q.GetAssetByID(ctx, *spend.TargetAssetID)
	if err != nil {
		return fmt.Errorf("asset not found: %w", err)
	}
	if asset.GameID != gameID {
		return httpErr(http.StatusConflict, "target asset belongs to another game")
	}
	if asset.AssetType != want {
		return httpErr(http.StatusConflict, fmt.Sprintf("target must be a %s asset", want))
	}
	if asset.IsDestroyed {
		return httpErr(http.StatusConflict, "asset is already destroyed")
	}
	var marginaliaID int64
	if spend.TargetMarginaliaID != nil {
		marginaliaID = *spend.TargetMarginaliaID
	}
	m, err := resolveBreakTarget(ctx, q, &asset, marginaliaID)
	if err != nil {
		return err
	}

	// Canonical tear + destroy-if-last + secret-visibility grant to the breaker
	// (or outright destruction when the target is blank).
	destroyed, err := breakAsset(ctx, q, manager, &asset, m, ownBreak(spend.PlayerID))
	if err != nil {
		return fmt.Errorf("tear marginalia: %w", err)
	}
	// breakAsset doesn't log the tear; emit the canonical marginalia.torn post
	// (with the owner re-describe prompt) like every other break. A blank asset
	// had nothing to tear — its asset.destroyed post carries the whole story.
	if g, gErr := q.GetGameByID(ctx, gameID); gErr == nil && m != nil {
		EmitMarginaliaTorn(ctx, q, manager, gameID, asset, *m, ownBreak(spend.PlayerID), destroyed, logRow(g))
	}

	spender := playerDisplayName(ctx, q, spend.PlayerID)
	owner := playerDisplayName(ctx, q, asset.OwnerID)
	body := fmt.Sprintf(
		"%s spent %d token(s) to break %s's %s (%s)",
		spender,
		finalCost,
		owner,
		assetMark(asset.ID, asset.Name),
		want,
	)
	if destroyed {
		body += ", destroying it"
	}
	// marginalia_id is null on a blank target — nothing was torn.
	meta := map[string]any{
		"effect":    "break",
		"asset_id":  asset.ID,
		"owner_id":  asset.OwnerID,
		"destroyed": destroyed,
	}
	if m != nil {
		meta["marginalia_id"] = m.ID
	}
	EmitShakeUpCommitted(ctx, q, manager, gameID, spend, finalCost, body, meta)
	return nil
}

// shakeUpBumpRank moves spender up one rank on the target track and pushes
// whoever was above them down one slot. Dummies are passed over.
func shakeUpBumpRank(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	track string,
	finalCost int16,
) error {
	playerID := spend.PlayerID
	cat := model.RankingCategory(track)
	spender := playerDisplayName(ctx, q, playerID)
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load rankings: %w", err)
	}
	// Build the category's rank→occupant map (nil = dummy/empty slot) so we can
	// climb past dummies. Dummy tokens occupy real rank slots (e.g. rank 1 in
	// 2–3p games), so "rank N-1" is not necessarily a real player — bumping must
	// pass over dummies and swap with the first *real* player above, matching the
	// engrailed ranking update (swapTokenPlayerWithAbove). Swapping into a dummy's
	// slot would corrupt the track and let a top-real player illegitimately "rise".
	occupant := map[int16]*int64{}
	var current int16
	for _, rk := range rankings {
		if rk.Category != cat {
			continue
		}
		occupant[rk.Rank] = rk.PlayerID
		if rk.PlayerID != nil && *rk.PlayerID == playerID {
			current = rk.Rank
		}
	}
	// Search upward from current-1 for the first real player to overtake; skip
	// dummy (nil) slots. No real player above → the spender is effectively at the
	// top, so the bump is a (logged) no-op.
	var target int16
	var displaced *int64
	for r := current - 1; r >= 1; r-- {
		if occupant[r] != nil {
			target = r
			displaced = occupant[r]
			break
		}
	}
	if target == 0 {
		// Already at the top (only dummies / nothing above) — the token is still
		// spent, nothing moves. The rules dwell on spends that change nothing, so
		// log it anyway.
		EmitShakeUpCommitted(ctx, q, manager, gameID, spend, finalCost,
			fmt.Sprintf("%s spent %d token(s) to rise on %s, but is already at the top — no change",
				spender, finalCost, shakeUpCategoryTitle(track)),
			map[string]any{"effect": "bump", "track": track, "changed": false})
		return nil
	}
	pid := playerID
	if err = q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
		GameID: gameID, PlayerID: &pid, Category: cat, Rank: target,
	}); err != nil {
		return fmt.Errorf("set bumped rank: %w", err)
	}
	if err = q.UpsertRanking(ctx, dbgen.UpsertRankingParams{
		GameID: gameID, PlayerID: displaced, Category: cat, Rank: current,
	}); err != nil {
		return fmt.Errorf("set displaced rank: %w", err)
	}
	updated, _ := q.ListRankingsByGame(ctx, gameID)
	broadcastEvent(ctx, manager, gameID, model.EventRankingsUpdated, model.RankingsUpdatedPayload{Rankings: updated})
	body := fmt.Sprintf("%s spent %d token(s) to rise to rank %d on %s",
		spender, finalCost, target, shakeUpCategoryTitle(track))
	if displaced != nil {
		body += fmt.Sprintf(" (displacing %s)", playerDisplayName(ctx, q, *displaced))
	}
	EmitShakeUpCommitted(ctx, q, manager, gameID, spend, finalCost, body,
		map[string]any{"effect": "bump", "track": track, "changed": true, "new_rank": target})
	return nil
}

// shakeUpTitleAlreadyClaimed reports whether titleID has been claimed anywhere in
// the game (ADR-007 game-wide uniqueness). It counts every claim site — Prologue
// choosing-phase claims, the ≤3-player extra-peer claim, and prior Shake-Up
// claims — and counts torn / destroyed claims too: a deposed monarch's title is
// still "already claimed", so it can't be re-minted onto a fresh peer.
func shakeUpTitleAlreadyClaimed(ctx context.Context, q *dbgen.Queries, gameID int64, titleID string) (bool, error) {
	claimed, err := q.ListClaimedTitleIDsByGame(ctx, gameID)
	if err != nil {
		return false, fmt.Errorf("load claimed titles: %w", err)
	}
	for _, c := range claimed {
		if c != nil && *c == titleID {
			return true, nil
		}
	}
	return false, nil
}

// validateShakeUpClaimTitle checks an announce-time claim-title spend: the chosen
// title must be a real, game-wide-unclaimed title, and the receiving asset must
// be one of the claimer's own peers with a free marginalia slot, or a note to put it on. It writes the
// error response and returns false on any failure. shakeUpClaimTitle re-checks
// authoritatively at commit (another claim could land while this spend is open).
func validateShakeUpClaimTitle(
	ctx context.Context,
	w http.ResponseWriter,
	q *dbgen.Queries,
	gameID, playerID int64,
	titleID *string,
	targetAssetID *int64,
) bool {
	if titleID == nil || gamepkg.TitleChoiceByID(*titleID) == nil {
		respondErr(w, http.StatusBadRequest, "target_title_id must be a valid title")
		return false
	}
	claimed, err := shakeUpTitleAlreadyClaimed(ctx, q, gameID, *titleID)
	if err != nil {
		respondInternalErr(w, nil, "could not check claimed titles", err)
		return false
	}
	if claimed {
		respondErr(w, http.StatusConflict, "that title has already been claimed")
		return false
	}
	if targetAssetID == nil {
		respondErr(w, http.StatusBadRequest, "target_asset_id (the peer to title) required for claim_title")
		return false
	}
	asset, err := q.GetAssetByID(ctx, *targetAssetID)
	if err != nil {
		respondLookup(ctx, w, err, http.StatusBadRequest, "target asset not found")
		return false
	}
	if asset.OwnerID != playerID {
		respondErr(w, http.StatusForbidden, "you can only title your own peer")
		return false
	}
	if asset.AssetType != model.AssetPeer || asset.IsDestroyed {
		respondErr(w, http.StatusBadRequest, "the title must be stamped on one of your peers")
		return false
	}
	room, err := titleRoomOf(ctx, q, asset.ID)
	if err != nil {
		respondInternalErr(w, nil, "could not inspect marginalia", err)
		return false
	}
	if !room.canBear() {
		respondErr(w, http.StatusConflict, "that peer has no marginalia that can carry a title")
		return false
	}
	return true
}

// titleRoom is where a claimed title could go on one peer (owner, 2026-12-15): into a free
// slot as a new marginalia, or, when all four slots are full, onto one of the intact notes
// that bears no title yet, which the claimer rewrites to carry it. A torn note keeps its
// slot, so it neither frees one nor can carry the title.
type titleRoom struct {
	freePos int16               // the first unused position, 0 when all four are full
	plain   []dbgen.Marginalium // intact notes with no title: the ones a full peer may pick from
}

// canBear is whether the peer can take a title at all: a free slot, or a note to put it on.
func (r titleRoom) canBear() bool { return r.freePos != 0 || len(r.plain) > 0 }

func titleRoomOf(ctx context.Context, q *dbgen.Queries, assetID int64) (titleRoom, error) {
	notes, err := q.ListMarginaliaByAsset(ctx, assetID)
	if err != nil {
		return titleRoom{}, fmt.Errorf("could not load marginalia: %w", err)
	}
	return titleRoomOfNotes(notes), nil
}

// titleRoomOfNotes is titleRoomOf's decision on the marginalia already loaded. The screen makes the
// same decision live (frontend lib/shakeUp/shakeUpTitle.ts), so both read game/testdata/title_room_cases.json.
func titleRoomOfNotes(notes []dbgen.Marginalium) titleRoom {
	used := map[int16]bool{}
	room := titleRoom{}
	for _, m := range notes {
		used[m.Position] = true
		if !m.IsTorn && m.Title == nil {
			room.plain = append(room.plain, m)
		}
	}
	for p := int16(1); p <= gamepkg.MaxMarginalia; p++ {
		if !used[p] {
			room.freePos = p
			break
		}
	}
	return room
}

// titleNote is the marginalia a spender picked to carry a title on a peer whose four slots
// are full, and the words it should read once it does: the commit's own input, since the
// pick is made when the cost is settled, not at the announce.
type titleNote struct {
	marginaliaID int64
	text         string
}

// titleFlavorText returns the player's freeform marginalia wording for a claimed
// title, or "" when they gave none or it just repeats the title's name.
func titleFlavorText(flavor *string, titleName string) string {
	if flavor == nil {
		return ""
	}
	f := strings.TrimSpace(*flavor)
	if f == titleName {
		return ""
	}
	return f
}

// shakeUpClaimTitle stamps a freshly claimed title as a marginalia on one of the
// claimer's peers (ADR-007). Unlike the pre-ADR stub — which minted a generic
// "New Title" artifact invisible to the line of succession — this routes through
// the same CreateTitleMarginalia + EstablishThrone path the Prologue uses, so a
// monarchy or heir claimed here is a real, contestable title: it trips the throne
// gate when it's the monarch, and currentMonarch / Propose Decree / the crown UI
// all pick it up. No artifact and no playing cards are created — the role lives
// on the marginalia.
//
// A peer with a free slot gets a new marginalia. A peer whose four slots are full needs
// `note`, the one the spender picked to carry the title (stampTitle).
func shakeUpClaimTitle(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
	note *titleNote,
) error {
	if spend.TargetTitleID == nil {
		return errors.New("target_title_id required")
	}
	titleID := *spend.TargetTitleID
	choice := gamepkg.TitleChoiceByID(titleID)
	if choice == nil {
		return httpErr(http.StatusConflict, "unknown title")
	}
	// Re-check uniqueness at commit: another player may have claimed this title
	// while the spend was open.
	claimed, err := shakeUpTitleAlreadyClaimed(ctx, q, gameID, titleID)
	if err != nil {
		return err
	}
	if claimed {
		return httpErr(http.StatusConflict, "that title has already been claimed")
	}
	if spend.TargetAssetID == nil {
		return errors.New("target_asset_id required")
	}
	asset, err := q.GetAssetByID(ctx, *spend.TargetAssetID)
	if err != nil {
		return fmt.Errorf("asset not found: %w", err)
	}
	if asset.OwnerID != spend.PlayerID || asset.AssetType != model.AssetPeer || asset.IsDestroyed {
		return httpErr(http.StatusConflict, "the title must be stamped on one of your own peers")
	}
	room, err := titleRoomOf(ctx, q, asset.ID)
	if err != nil {
		return fmt.Errorf("inspect marginalia: %w", err)
	}
	m, onExisting, err := stampTitle(ctx, q, spend, asset.ID, choice, room, note)
	if err != nil {
		return err
	}

	// Claiming the monarch title trips the one-way throne gate the succession
	// hinges on — exactly as the Prologue claim does.
	if titleID == gamepkg.TitleMonarch {
		if err = q.EstablishThrone(ctx, gameID); err != nil {
			return fmt.Errorf("establish throne: %w", err)
		}
	}

	// Broadcast the new marginalia so connected clients update the peer's card and
	// flip throne_established live (ws/assets.ts, establishThroneIfMonarch) — that's
	// what lights up the Phase D crown UI without a refresh.
	event := model.EventMarginaliaAdded
	if onExisting {
		event = model.EventMarginaliaUpdated
	}
	broadcastEvent(ctx, manager, gameID, event, model.MarginaliaPayload{
		AssetID:    asset.ID,
		Marginalia: m,
	})

	spender := playerDisplayName(ctx, q, spend.PlayerID)
	body := fmt.Sprintf("%s spent %d token(s) to claim the title %s on %s",
		spender, finalCost, assetMark(0, choice.Name), assetMark(asset.ID, asset.Name))
	// The marginalia text is public record (the peer's card shows it), so the
	// line carries it, as it finally reads, whenever it says more than the title's own name.
	if flavor := titleFlavorText(&m.Text, choice.Name); flavor != "" {
		body += ": " + curlyQuote(flavor)
	}
	EmitShakeUpCommitted(ctx, q, manager, gameID, spend, finalCost, body,
		map[string]any{
			"effect":        "claim_title",
			"title":         titleID,
			"asset_id":      asset.ID,
			"marginalia_id": m.ID,
		})
	return nil
}

// stampTitle writes the claimed title onto the peer: a new marginalia in the free slot, or, on a
// peer whose four slots are full, onto the note the spender picked, rewritten to the words they
// settled on (owner, 2026-12-15: "let the player edit an existing note to add the title"; the
// Prologue already lets a character hold several titles). onExisting says which, for the event.
//
// Refused, each a 409 the spender reads, rolling the whole commit back (the tokens too):
//   - a pick sent for a peer that has a free slot: the client drew the picker from a peer that
//     was full, and a full peer never frees a slot (a torn note keeps its place), so this is a
//     stale screen, and the title goes where the server says;
//   - no pick for a full peer: a tab that predates the picker, or one that drew the peer with
//     a free slot before a note was added. Reload shows the picker.
//
// A title is news to every player but the spender, as a title stamped on a new note was
// (asset_news.go: a Shake-Up title is the spender's note added). On an existing note it is
// recorded the same way, so the claim lights the same dot whichever way it landed.
func stampTitle(
	ctx context.Context,
	q *dbgen.Queries,
	spend *dbgen.ShakeUpSpend,
	assetID int64,
	choice *gamepkg.PrologueChoice,
	room titleRoom,
	note *titleNote,
) (m dbgen.Marginalium, onExisting bool, err error) {
	titleID := choice.ID
	switch {
	case room.freePos != 0 && note != nil:
		return m, false, httpErr(http.StatusConflict,
			"that peer has a free marginalia slot, so the title takes a new one: reload the page")
	case room.freePos != 0:
		// The marginalia text is the player's freeform flavor; the title id is the
		// immutable role. Default to the title's display name when no flavor is given.
		text := choice.Name
		if flavor := titleFlavorText(spend.TitleFlavor, choice.Name); flavor != "" {
			text = flavor
		}
		m, err = q.CreateTitleMarginalia(ctx, dbgen.CreateTitleMarginaliaParams{
			AssetID:  assetID,
			Position: room.freePos,
			Text:     text,
			Title:    &titleID,
		})
		if err != nil {
			return m, false, fmt.Errorf("create title marginalia: %w", err)
		}
	case note == nil:
		return m, false, httpErr(http.StatusConflict,
			"that peer's marginalia are full: reload the page to choose which one carries the title")
	default:
		text := strings.TrimSpace(note.text)
		if text == "" {
			return m, false, httpErr(http.StatusBadRequest, "write the marginalia that will carry the title")
		}
		if n := len([]rune(text)); n > maxMarginaliaLen {
			return m, false, httpErr(http.StatusBadRequest,
				fmt.Sprintf("the marginalia must be at most %d characters (this one is %d)", maxMarginaliaLen, n))
		}
		m, err = q.SetMarginaliaTitle(ctx, dbgen.SetMarginaliaTitleParams{
			ID: note.marginaliaID, AssetID: assetID, Text: text, Title: &titleID,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return m, false, httpErr(
				http.StatusConflict,
				"that marginalia can no longer carry the title (it was torn, already bears a title, or is not on that peer): choose another",
			)
		}
		if err != nil {
			return m, false, fmt.Errorf("set the title on the marginalia: %w", err)
		}
		onExisting = true
	}
	// A title stamped on a peer is a note added: news to all but the spender.
	if err = recordAssetNews(ctx, q, assetID, newsNoteAdded, &m.ID, &spend.PlayerID); err != nil {
		return m, onExisting, fmt.Errorf("record the title's note: %w", err)
	}
	return m, onExisting, nil
}
