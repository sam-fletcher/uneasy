package handler

import (
	"context"
	"fmt"
	"maps"
	"strconv"
	"strings"

	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// system_posts.go — convenience emitters for the unified chat log.
//
// Each helper wraps EmitSystemPost (in posts.go) with the right
// system_code, severity, and id anchors for one event class. Call them
// alongside the existing broadcastEvent(ctx, ) at canonical emission sites
// so the chat feed and the WebSocket stream stay in lockstep.
//
// All helpers are best-effort: a failed post never rolls back the
// underlying state change. See PUBLIC_RECORD_SIDEBAR_SPEC.md, Part 2.

// planLabel turns "make_demands" into "Make Demands". Used for the
// human-readable body of plan.* system posts.
func planLabel(t model.PlanType) string {
	parts := strings.Split(string(t), "_")
	for i, p := range parts {
		if len(p) > 0 {
			parts[i] = strings.ToUpper(p[:1]) + p[1:]
		}
	}
	return strings.Join(parts, " ")
}

// playerPlainName resolves a player ID to its bare display name, with no log
// markup. Falls back to "Player N" if the lookup fails so the caller still has
// something to print.
//
// Use this only OUTSIDE chat log bodies — HTTP error messages, secret text,
// scene entries, structured system_data fields. Inside a log body use
// playerDisplayName, which marks the name so the feed can colour it.
func playerPlainName(ctx context.Context, q *dbgen.Queries, playerID int64) string {
	if name, ok := knownPlayerName(ctx, playerID); ok {
		return name
	}
	p, err := q.GetPlayerByID(ctx, playerID)
	if err != nil {
		return fmt.Sprintf("Player %d", playerID)
	}
	return p.DisplayName
}

// playerMark renders a player's name for log bodies, tagging it with the
// player's id so the chat feed can paint it in that player's colour — the same
// identity channel a chat message's byline already uses (hierarchy-plan S4).
// It is to players what assetMark is to assets: the one place a name is
// wrapped, so there is one syntax for the feed to parse.
//
// Syntax: @@<id>|<name>@@. Two constraints shaped it:
//   - It must survive the feed's escapeHtml pass untouched, so it contains no
//     &, <, or > — the escaper is the first thing renderLogBody runs, and a
//     delimiter that got rewritten into an entity would be unparseable.
//   - It must not collide with user text. Log bodies quote player-authored
//     marginalia, rumors, laws, and free-text answers verbatim. The doubled
//     sentinel is the **…** lesson applied again — a stray '@' (or even a lone
//     '@@') can't trip the parser, since a mark only matches with digits and a
//     '|' between its delimiters.
//
// Names containing '@', '|', or '*' are returned PLAIN: the first two would
// make the token ambiguous, and '*' could pair with an assetMark elsewhere in
// the same body and split an <em> across the token. Losing the colour on such
// a name is the graceful failure; emitting a malformed token is not.
func playerMark(playerID int64, name string) string {
	name = stripFences(name)
	if strings.ContainsAny(name, "@|*") {
		return name
	}
	return fmt.Sprintf("@@%d|%s@@", playerID, name)
}

// playerDisplayName resolves a player ID to a marked name for log bodies,
// mirroring assetDisplayName. This is the default for anything that ends up in
// a system post's body; see playerPlainName for the exceptions.
func playerDisplayName(ctx context.Context, q *dbgen.Queries, playerID int64) string {
	return playerMark(playerID, playerPlainName(ctx, q, playerID))
}

// fallbackAssetName is the placeholder used in log bodies when an asset can't
// be resolved (deleted, or a nil id), so the line still reads cleanly.
const fallbackAssetName = "an asset"

// assetMark renders a player-authored asset name for log bodies. Names are
// emphasised (wrapped in **…**) rather than quoted so they stand out from the
// surrounding prose without quote clutter; the chat feed renders this markup
// as italic, not bold — a deliberate style choice for names, independent of
// the app's font weights (see ChatPanel.renderLogBody). Marginalia, rumor,
// secret, and free-text choices stay quoted — emphasis is reserved for names.
// playerMark below is the player-name half of the same convention.
//
// Say which asset is named: the id lets the chat open its card (log_assets.go). Pass 0 only
// when there is no asset (a peer still being made, a title), and the name stays plain; it is
// tagged all the same, so it keeps its place among the line's names.
func assetMark(assetID int64, name string) string {
	// A mark is one line: the feed's ASSET_MARK does not reach across a line break.
	name = strings.TrimSpace(strings.Join(strings.FieldsFunc(stripFences(name), isLineBreak), " "))
	if name == "" {
		return fallbackAssetName
	}
	return assetRefFence + strconv.FormatInt(assetID, 10) + assetRefFence + "**" + name + "**"
}

// isLineBreak is the set a JavaScript regexp's "." does not match.
func isLineBreak(r rune) bool {
	return r == '\n' || r == '\r' || r == '\u2028' || r == '\u2029'
}

// assetDisplayName resolves an asset id to a marked (bolded) name for log
// bodies, falling back to fallbackAssetName on any lookup failure.
func assetDisplayName(ctx context.Context, q *dbgen.Queries, assetID int64) string {
	if a, err := q.GetAssetByID(ctx, assetID); err == nil {
		return assetMark(a.ID, a.Name)
	}
	return fallbackAssetName
}

// notesSuffix renders a plan's free-text preparation notes as a trailing clause
// for a PreparedDescriber descriptor (so naming the structured target doesn't
// drop the preparer's flavour text), or "" when the notes are blank.
func notesSuffix(plan dbgen.Plan) string {
	if plan.PreparationNotes == nil {
		return ""
	}
	if n := strings.TrimSpace(*plan.PreparationNotes); n != "" {
		return " — " + curlyQuote(n)
	}
	return ""
}

// logRow returns the row anchor to stamp on a chat log post for the given
// game, or nil when the game currently has no valid row to anchor to.
//
// This exists because scene_posts.row_number is FK-checked against
// public_record_rows, which only holds rows 1–13 and only after the main event
// begins. A game's current_row sits OUTSIDE that range in two common cases:
//
//   - the prologue, where current_row is still 0; and
//   - the Shake-Up, where advanceRowInner has pushed current_row to 14.
//
// Passing current_row blind in either case violates the FK, and because
// EmitSystemPost is best-effort the post is dropped. Every emitter that takes a
// row anchor should be fed through here rather than &game.CurrentRow — an
// unanchored post still appears in the feed, it just isn't a jump target for
// the Public Record sidebar, which is the correct outcome when no row exists.
func logRow(game dbgen.Game) *int16 {
	if game.CurrentRow < 1 || game.CurrentRow > publicRecordRowCount {
		return nil
	}
	row := game.CurrentRow
	return &row
}

// preparedLogBody is the default plan.prepared line. The notes are the
// preparer's own words, so they are quoted in curly marks and fenced: the chat
// shows them as typed (a typed **x** or @@1|name@@ stays as written). Blank
// notes add no quote.
func preparedLogBody(preparer, label, notes string) string {
	words := ""
	if notes != "" {
		words = curlyQuote(notes)
	}
	return fmt.Sprintf("%s prepared %s: %s", preparer, label, words)
}

// EmitPlanPrepared writes the boundary post for plan.prepared, anchored on the
// plan's row. The Public Record sidebar's plan-tap gesture jumps to this post.
//
// It posts nothing while plan.RowNumber is nil. A Make War or Clandestinely Liaise
// declaration has no row until its delay vote places it, and until then it is not a
// preparation at all: a vote that falls past row 13 cancels the plan, and "nothing was
// prepared" must not contradict a line already in the log (see
// docs/rulings/plans-that-fall-through.md). placePlanOnRow calls this once the vote
// places the plan, so the table hears of the preparation exactly once, on its row.
func EmitPlanPrepared(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan) {
	if plan.RowNumber == nil {
		return
	}
	planID := plan.ID
	preparer := playerDisplayName(ctx, q, plan.PreparerID)
	notes := ""
	if plan.PreparationNotes != nil {
		notes = strings.TrimSpace(*plan.PreparationNotes)
	}
	body := preparedLogBody(preparer, planLabel(plan.PlanType), notes)
	// A handler may supply a custom descriptor (e.g. Spread Rumors names the
	// target asset and hides a kept-secret rumor's text).
	if h, ok := GetHandler(plan.PlanType); ok {
		if describer, ok := h.(PreparedDescriber); ok {
			resData := loadResolutionData(plan.ResolutionData)
			if descriptor, ok := describer.PreparedDescriptor(ctx, q, plan, &resData); ok {
				body = fmt.Sprintf("%s %s", preparer, descriptor)
			}
		}
	}
	EmitSystemPost(ctx, q, manager, plan.GameID, "plan.prepared",
		model.SeverityImportant, body,
		plan.RowNumber, &planID, nil,
		map[string]any{"plan_type": string(plan.PlanType), "preparer_id": plan.PreparerID})
}

// EmitPlanDeclared writes the plan.declared line for a Make War or Clandestinely
// Liaise declaration: the table's word on the plan while its delay vote is open.
// The log never refers to an event it has not already introduced, so the line
// names the plan's parties here, before any join, fall-through or placement can
// mention them. It is posted at declaration, inside the prepare transaction, and
// carries no notes: those appear in the prepared line once the vote places the
// plan. It posts only for a plan with no row, which is what a delay vote is.
// Anchored on the row being played, as the other Make War lines are.
func EmitPlanDeclared(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan) {
	if plan.RowNumber != nil {
		return
	}
	if !isDelayRevealPlanType(plan.PlanType) {
		return
	}
	// The row comes from the game. If that read fails, the line posts unanchored. That
	// is a fallback in name only: inside the prepare transaction a failed read aborts
	// the transaction, and the post goes with it.
	var row *int16
	if game, err := q.GetGameByID(ctx, plan.GameID); err == nil {
		row = logRow(game)
	}
	planID := plan.ID
	preparer := playerDisplayName(ctx, q, plan.PreparerID)
	resData := loadResolutionData(plan.ResolutionData)
	EmitSystemPost(ctx, q, manager, plan.GameID, "plan.declared",
		model.SeverityImportant, declaredLogBody(ctx, q, plan, preparer, &resData),
		row, &planID, nil,
		map[string]any{"plan_type": string(plan.PlanType), "preparer_id": plan.PreparerID})
}

// declaredLogBody is the plan.declared line. Its names come from the same helpers
// as the prepared line, so they stay pressable. A name that does not resolve reads
// as those helpers' fallback: an unresolved enemy as "Player N", an unresolved peer
// as "an asset". When the plan has no enemy list or no peers at all, the line drops
// the names and says only what was declared: "alice declared war." or "alice called
// a secret meeting." The line is never empty.
func declaredLogBody(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	preparer string,
	resData *ResolutionData,
) string {
	const tail = " The delay vote decides when."
	if plan.PlanType == model.PlanMakeWar {
		if mw := resData.MakeWar; mw != nil && len(mw.EnemyPlayerIDs) > 0 {
			if names, err := playerMarks(ctx, q, plan.GameID, mw.EnemyPlayerIDs); err == nil {
				return fmt.Sprintf("%s declared war on %s.%s", preparer, strings.Join(names, ", "), tail)
			}
		}
		return fmt.Sprintf("%s declared war.%s", preparer, tail)
	}
	if l := resData.Liaise; l != nil && l.PreparerPeerID != nil && l.PartnerPeerID != nil {
		return fmt.Sprintf("%s called a secret meeting between %s and %s.%s", preparer,
			assetDisplayName(ctx, q, *l.PreparerPeerID), assetDisplayName(ctx, q, *l.PartnerPeerID), tail)
	}
	return fmt.Sprintf("%s called a secret meeting.%s", preparer, tail)
}

// EmitPlanResolving writes the system post marking the moment a plan starts
// resolving. Most plans post it from the kickoff, when a pending plan flips to
// resolving. Two do not flip, and post it from their own handler: a festivity's
// duel, when it is created resolving, and a Spread Propaganda counter, whose line
// comes at its parent's close (spPostCounterResolving), not when it is created.
// It mirrors EmitPlanResolved's make/mar tier (IMPORTANT) so the start and end of
// a resolution read at the same weight in the log.
func EmitPlanResolving(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan) {
	planID := plan.ID
	EmitSystemPost(ctx, q, manager, plan.GameID, "plan.resolving",
		model.SeverityImportant,
		fmt.Sprintf("%s is resolving.", planLabel(plan.PlanType)),
		plan.RowNumber, &planID, nil,
		map[string]any{"plan_id": plan.ID})
}

// planFellThroughBody is the whole account the table gets of a plan that never
// came together. A fallen-through plan never reaches the Public Record — it is
// cancelled precisely because no valid row exists, so row_number stays NULL and
// nothing renders — which makes this post the only surface the event has.
//
// So it names all four things a player needs: the cause (a chosen delay past
// row 13, with the ending mode's part in it spelled out), what happened to the
// plan token, that the preparer's turn is NOT spent — nothing was prepared, so
// PreparePlan's deferred focus pass never fires — and the one thing they may not
// do with it. It says "fell through" rather than "cancelled": nobody cancelled
// it, and the word assigns blame that belongs to no one
// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §6).
// It also returns the row to anchor the post to. A fallen-through plan has no
// row of its own, so the anchor is the row the table is actually on — the one
// whose turn this happened during. Without it the post is the only account of
// the event AND unreachable from the Public Record sidebar.
func planFellThroughPost(ctx context.Context, q *dbgen.Queries, plan dbgen.Plan) (body string, rowAnchor *int16) {
	label := planLabel(plan.PlanType)
	preparer := playerDisplayName(ctx, q, plan.PreparerID)

	cause := "the chosen delay landed past row 13"
	if game, err := q.GetGameByID(ctx, plan.GameID); err == nil {
		rowAnchor = logRow(game)
		switch {
		case game.EndingMode == nil:
			cause += ", and the table has not settled how the game ends"
		case *game.EndingMode == EndingModeSmoothLanding:
			cause += ", and under a Smooth Landing nothing may land there"
		case *game.EndingMode == EndingModeExplosiveFinale:
			cause += ", and " + preparer + "'s one Explosive Finale plan is already spent, " +
				"so there was no room left on row 13"
		}
	}

	return fmt.Sprintf(
		"%s fell through: %s. Nothing was prepared, so nothing is spent and the plan blocks no other player; "+
			"%s may still prepare a different plan or refresh assets this turn, "+
			"though not another %s this row.",
		label, cause, preparer, label), rowAnchor
}

// EmitPlanResolved writes the system post for a plan resolution. result
// is "make", "mar", or "cancelled" — matching EventPlanResolved's Result
// field. Every outcome gets IMPORTANT severity: a plan falling through is a
// turn-affecting event, not the footnote its old DEFAULT severity made it.
func EmitPlanResolved(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, plan dbgen.Plan, result string) {
	planID := plan.ID
	var code, body string
	severity := model.SeverityImportant
	// Most outcomes anchor to the plan's own row; a fall-through has none and
	// anchors to the row the table is on instead (see planFellThroughPost).
	rowAnchor := plan.RowNumber
	switch result {
	case "make":
		code = "plan.resolved.make"
		body = fmt.Sprintf("%s succeeded.", planLabel(plan.PlanType))
	case "mar":
		code = "plan.resolved.mar"
		body = fmt.Sprintf("%s marred.", planLabel(plan.PlanType))
	case "cancelled":
		code = "plan.cancelled"
		body, rowAnchor = planFellThroughPost(ctx, q, plan)
	case fizzledOutcome:
		// No roll, no make, no mar: the plan closed with no effect — its target
		// was gone and nothing else could be aimed at (plan_reaim.go), or a
		// counter-propaganda plan was declined (plan_spread_propaganda.go). The
		// explaining line was posted beside this one; this just closes the span. Keeps the generic
		// plan.resolved code so the chat files it as a plain "Resolved".
		code = "plan.resolved"
		// "Came to nothing" sounded like a failure, and a declined counter-propaganda
		// shares a plan type with the plan it answers, so the line has to say which
		// ended and that the other carries on.
		body = fmt.Sprintf("%s closed with no effect.", planLabel(plan.PlanType))
		if sp := loadResolutionData(plan.ResolutionData).SpreadPropaganda; sp != nil && sp.OriginalPlanID != nil {
			body = "The counter-propaganda is over: declined, so it closes with no effect. " +
				counterParentLine(ctx, q, *sp.OriginalPlanID)
		}
	default:
		code = "plan.resolved"
		body = fmt.Sprintf("%s resolved (%s).", planLabel(plan.PlanType), result)
	}
	// A handler may supply a custom resolution line (e.g. Host Festivity reads
	// "The festivity drew to a close." rather than the tautological
	// "Host Festivity succeeded."). The code/severity stay outcome-derived.
	if h, ok := GetHandler(plan.PlanType); ok {
		if describer, ok := h.(ResolvedDescriber); ok {
			if custom, ok := describer.ResolvedDescriptor(ctx, q, plan, result); ok {
				body = custom
			}
		}
	}
	// What the plan caused, and what comes next and who acts (principle 3's
	// returning-player test). A fall-through already says what is next for its
	// preparer, and it ended nothing in play.
	if result != "cancelled" {
		if after := planAftermath(ctx, q, plan); after != "" {
			body += " " + after
		}
	}
	EmitSystemPost(ctx, q, manager, plan.GameID, code, severity, body,
		rowAnchor, &planID, nil,
		map[string]any{"plan_id": plan.ID, "result": result})

	// Close this plan's plan-scene, if it opened one (adr/CHAT_OVERHAUL_PLAN.md
	// Phase 5). Every result closes it — a cancelled plan can't leave one
	// dangling — and this single choke point covers every EmitPlanResolved
	// call site (a plan's close in its move's transaction, plus resolvePlan and each
	// plan's own custom completion route) without touching them individually.
	closePlanSceneIfAny(ctx, q, manager, plan)
}

// mainCharacterNote is the sentence a take or a destruction adds when the asset was
// its owner's main character, so the table can tell why the replacement screen
// appears even when no plan ends with it (a surrender claim, a battle cost). The
// caller passes the asset as it stood BEFORE the change: a transfer clears the
// flag, so the post-change row can no longer say. It is the asset's own status, not
// a check of whether the owner now lacks one, so it can't blame an ordinary asset
// taken from a player who was already short.
func mainCharacterNote(ctx context.Context, q *dbgen.Queries, wasMainCharacter bool, ownerID int64) string {
	if !wasMainCharacter {
		return ""
	}
	return fmt.Sprintf(" That was %s's main character.", playerDisplayName(ctx, q, ownerID))
}

// counterParentLine says what a declined counter-propaganda leaves of the plan it
// answered. A counter opens only once that plan owes no step (spCounterWaitsOnParent),
// and it resolves in the same request that completes its last step, so by the time
// a counter can be declined the parent has already ended.
func counterParentLine(ctx context.Context, q *dbgen.Queries, parentID int64) string {
	if _, err := q.GetPlanByID(ctx, parentID); err != nil {
		return ""
	}
	return "The Spread Propaganda it answered has already ended."
}

// rankingGlyphSymbol maps a rankingMove glyph keyword to its chat symbol.
// "up" performed an up-swap (an adjacent-preparer cancel is two of these that
// undo each other); "top" sits atop the track with no real rival to overtake.
//
// Both stay plain text inside the body — these are inline annotations on a
// list of movers, not the row's family mark, which the log-marks plan reserves
// for LogMark.svelte (rule 3: never bake a mark into a body string).
//
// `↑` is verified present in the shipped Spectral woff2, so it renders in the
// app's own font. A crown emoji (U+1F451) used to sit on the "top" case and
// was replaced by the word: it is an emoji-presentation character (colour on
// many platforms — the same fault that retired the speaking-head emoji), and a
// screen reader announced it as "crown". The word carries the same meaning in
// every channel at once. Written out here rather than quoted so S3's
// no-marks-in-handler guard can't trip over this comment.
func rankingGlyphSymbol(glyph string) string {
	switch glyph {
	case "up":
		return "↑"
	case "top":
		return "(top)"
	default:
		return "?"
	}
}

// categoryTitle capitalizes a ranking category for display ("power" → "Power").
func categoryTitle(cat model.RankingCategory) string {
	s := string(cat)
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// rankingUpdateLines narrates the algorithmic ranking update applied when
// crossing an engrailed line (after rows 4/8/12) for the chat feed. Other
// ranking changes (shake-up, prologue) are not in scope for v1. The caller
// writes the lines together (writeSystemPosts).
//
// It returns, in order:
//   - a Boundary headline that anchors the Public Record rail,
//   - per category (in display order) an Important header,
//   - for each prepared plan a Default numbered line listing its preparers and
//     their movement symbols (see rankingGlyphSymbol),
//   - an Important "Standing:" line with the category's resulting rank order,
//   - a Default sentence explaining the clear when every plan was prepared,
//   - a Default "no preparations" line for an untouched category.
//
// rowNumber is the new row just entered; the engrailed line sits after the
// preceding row, which is what the headline names.
func rankingUpdateLines(rowNumber int16, diff *rankingUpdateDiff) []systemPostLine {
	// No mark in the body (adr/LOG_MARKS_PLAN.md rule 3). This post is
	// SeverityBoundary but never renders through `.boundary` — every ranking.*
	// post collapses into the ranking-group card — so its mark is the
	// `<LogMark family="ranking">` in `.ranking-headline`, client-side.
	lines := []systemPostLine{{
		code:     "ranking.updated",
		severity: model.SeverityBoundary,
		body:     fmt.Sprintf("Rankings update — after Row %d", rowNumber-1),
		data:     map[string]any{"row_number": rowNumber, "diff": diff},
	}}

	if diff == nil {
		return lines
	}

	add := func(code string, severity int32, body string, data map[string]any) {
		lines = append(lines, systemPostLine{code: code, severity: severity, body: body, data: data})
	}
	for _, cat := range diff.Categories {
		add("ranking.category", model.SeverityImportant, categoryTitle(cat.Category),
			map[string]any{"category": string(cat.Category)})

		if len(cat.Plans) == 0 {
			add("ranking.empty", model.SeverityDefault, "No preparations, ranks unchanged.",
				map[string]any{"category": string(cat.Category)})
			continue
		}

		// Each movement, in order
		for i, plan := range cat.Plans {
			var movers []string
			for _, m := range plan.Movers {
				movers = append(movers, fmt.Sprintf("%s %s",
					playerMark(m.PlayerID, m.Name), rankingGlyphSymbol(m.Glyph)))
			}
			body := fmt.Sprintf("%d. %s: %s", i+1, planLabel(plan.PlanType), strings.Join(movers, ", "))
			add("ranking.plan", model.SeverityDefault, body,
				map[string]any{"category": string(cat.Category), "plan_type": string(plan.PlanType)})
		}

		// The resulting ranks for the category — the payoff of the update.
		// Only occupied ranks appear; dummy/filler slots are omitted, so the
		// rank numbers may skip (e.g. "2 Sam · 4 Charlie").
		if len(cat.Final) > 0 {
			var ranks []string
			for _, st := range cat.Final {
				ranks = append(ranks, fmt.Sprintf("%d %s", st.Rank, playerMark(st.PlayerID, st.Name)))
			}
			add("ranking.standing", model.SeverityImportant,
				fmt.Sprintf("New Ranks: %s", strings.Join(ranks, " · ")),
				map[string]any{"category": string(cat.Category), "final": cat.Final})
		}

		if cat.Cleared {
			add("ranking.cleared", model.SeverityDefault,
				"All plans were prepared → they're now freely available",
				map[string]any{"category": string(cat.Category)})
		}
	}
	return lines
}

// EmitAssetDestroyed / Leveraged / Refreshed write the corresponding
// asset.* system post. rowNumber is the row at which the change happens —
// pass logRow(game), which is nil outside the main event's rows 1–13.
func EmitAssetDestroyed(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	rowNumber *int16,
) {
	emitAssetDestroyedAt(ctx, q, manager, gameID, asset, rowNumber, model.SeverityDefault)
}

// emitAssetDestroyedAt is EmitAssetDestroyed at a chosen severity: a destruction
// that is another player's break rides at Important (see breakSeverity).
func emitAssetDestroyedAt(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	rowNumber *int16,
	severity int32,
) {
	EmitSystemPost(ctx, q, manager, gameID, "asset.destroyed",
		severity,
		fmt.Sprintf("%s destroyed.", assetMark(asset.ID, asset.Name))+
			mainCharacterNote(ctx, q, asset.IsMainCharacter, asset.OwnerID),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID})
}

func EmitAssetLeveraged(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	rowNumber *int16,
) {
	EmitSystemPost(ctx, q, manager, gameID, "asset.leveraged",
		model.SeverityDefault,
		fmt.Sprintf("%s leveraged.", assetMark(asset.ID, asset.Name)),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID})
}

// EmitRollCommit writes the Default chat-system entry for a single dice
// commit (asset leverage or banked-die spend) — "X's asset aided/interfered
// with Y" is adversarial narrative, not routine bookkeeping (Chat Overhaul
// Phase 1f). leveraged == nil means a banked-die commit; the chat
// substitutes "banked die" in that case.
func EmitRollCommit(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	player *dbgen.Player,
	isInterference bool,
	leveraged *dbgen.Asset,
) {
	playerName := playerDisplayName(ctx, q, player.ID)
	target := "the roll"
	if mc, err := q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: roll.GameID, OwnerID: roll.ActorID,
	}); err == nil {
		target = assetMark(mc.ID, mc.Name)
	}
	source := "banked die"
	if leveraged != nil {
		source = assetMark(leveraged.ID, leveraged.Name)
	}
	verb := "aided"
	if isInterference {
		verb = "interfered with"
	}
	body := fmt.Sprintf("%s's %s %s %s.", playerName, source, verb, target)
	EmitSystemPost(ctx, q, manager, roll.GameID, "roll.commit",
		model.SeverityDefault, body,
		roll.RowNumber, roll.PlanID, nil,
		map[string]any{
			"roll_id":         roll.ID,
			"player_id":       player.ID,
			"is_interference": isInterference,
		})
}

// EmitDifficultyVoteResolved writes the Default chat entry that records the
// outcome of a difficulty vote. The ballot is hidden during voting but
// revealed simultaneously once the last vote lands (the "3, 2, 1" reveal in
// the rules), so it's public by the time this fires. Votes follow the rules'
// convention: −1 per yea (lower the difficulty), +1 per nay (raise it).
//
// adjusted is the post-vote difficulty (already clamped to 1–6 by the caller).
func EmitDifficultyVoteResolved(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	votes []dbgen.DifficultyVote,
	adjusted int16,
) {
	var lowered, raised int
	ballot := make([]map[string]any, 0, len(votes))
	for _, v := range votes {
		if v.Vote < 0 {
			lowered++
		} else {
			raised++
		}
		ballot = append(ballot, map[string]any{"player_id": v.PlayerID, "vote": v.Vote})
	}
	body := fmt.Sprintf("Difficulty vote: %d to lower, %d to raise — difficulty %d → %d",
		lowered, raised, roll.Difficulty, adjusted)
	EmitSystemPost(ctx, q, manager, roll.GameID, "roll.vote_resolved",
		model.SeverityDefault, body,
		roll.RowNumber, roll.PlanID, nil,
		map[string]any{
			"roll_id":             roll.ID,
			"base_difficulty":     roll.Difficulty,
			"adjusted_difficulty": adjusted,
			"lowered":             lowered,
			"raised":              raised,
			"ballot":              ballot,
		})
}

// EmitRollResolved writes the Important chat entry recording a dice roll's
// outcome: the result (distinct uncancelled faces) against the effective
// difficulty, and whether that made or marred. For a plan roll this sits one
// tier below the plan.resolved.* post — it's the dice-level detail behind the
// plan outcome.
//
// The post also keeps how many dice were thrown, for the chat's line that holds
// the result back (DECISIONS "The roll's sheet"). dice_for is every die that is
// not interference: the roller's and the aid, the ones an opposing die cancelled
// included. dice_against is every interference die, whether or not it cancelled
// one.
func EmitRollResolved(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	result int16,
	outcome string,
	effectiveDifficulty int16,
	dice []dbgen.DiceRollDice,
) {
	var diceFor, diceAgainst int
	for _, d := range dice {
		if d.IsInterference {
			diceAgainst++
		} else {
			diceFor++
		}
	}
	actor := playerDisplayName(ctx, q, roll.ActorID)
	verdict := "Mar"
	if outcome == makeOutcome {
		verdict = "Make"
	}
	body := fmt.Sprintf("%s rolled %d vs difficulty %d → %s",
		actor, result, effectiveDifficulty, verdict)
	EmitSystemPost(ctx, q, manager, roll.GameID, "roll.resolved",
		model.SeverityImportant, body,
		roll.RowNumber, roll.PlanID, nil,
		map[string]any{
			"roll_id":              roll.ID,
			"result":               result,
			"outcome":              outcome,
			"effective_difficulty": effectiveDifficulty,
			"dice_for":             diceFor,
			"dice_against":         diceAgainst,
		})
}

// EmitRollSkipLeverage writes the Trace chat entry (a no-op notice) that fires when the
// leverage stage is short-circuited because no participant can add a die.
func EmitRollSkipLeverage(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
) {
	EmitSystemPost(ctx, q, manager, roll.GameID, "roll.skip_leverage",
		model.SeverityTrace,
		"No dice can be added — rolling immediately.",
		roll.RowNumber, roll.PlanID, nil,
		map[string]any{"roll_id": roll.ID})
}

// EmitAssetsRefreshedBatch writes one combined Default post for the focus
// player's step-5 batch refresh ("Sam refreshed A, B, and C.") in place of a
// per-asset burst — a turn action deserves one visible line, not up to
// 13 bare "refreshed." lines (Chat Overhaul Phase 1f). It is the only
// per-turn refresh line; the Shake-Up's opening refresh is written by
// EmitShakeUpBegan instead.
func EmitAssetsRefreshedBatch(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, actorID int64,
	assets []dbgen.Asset,
	rowNumber int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	names := make([]string, 0, len(assets))
	ids := make([]int64, 0, len(assets))
	for _, a := range assets {
		names = append(names, assetMark(a.ID, a.Name))
		ids = append(ids, a.ID)
	}
	body := fmt.Sprintf("%s refreshed %s.", actor, joinWithAnd(names))
	EmitSystemPost(ctx, q, manager, gameID, "asset.refreshed",
		model.SeverityDefault, body,
		&rowNumber, nil, nil,
		map[string]any{"asset_ids": ids, "actor_id": actorID})
}

// joinWithAnd formats a string list as English prose: "A" / "A and B" /
// "A, B, and C".
func joinWithAnd(items []string) string {
	switch len(items) {
	case 0:
		return ""
	case 1:
		return items[0]
	case 2:
		return items[0] + " and " + items[1]
	default:
		return strings.Join(items[:len(items)-1], ", ") + ", and " + items[len(items)-1]
	}
}

// ── Asset & marginalia lifecycle (add / edit / tear / take / main-character) ────
//
// These emitters back the goal of a chat log from which the full game state can
// be reconstructed. Severity follows the scale in model/severity.go:
//   - adds (asset, marginalia) → Default: a new piece of state appeared.
//   - edits (rename, marginalia text) → Trace: a tweak to existing state.
//   - tear / take / main-character → Default: notable, often adversarial moves.
//
// Marginalia are a first-class game concept, not throwaway notes, so their text
// is always carried in the body (adds and edits alike) for reconstruction.

// EmitAssetCreated writes the Default asset.created post — a real board-state
// change, not bookkeeping. When the asset is born with marginalia (CreateAsset
// accepts an initial set), they're folded into the same line so the creation
// reads as a single event rather than a burst of per-marginalia adds.
// rowNumber is nullable: the prologue creates assets before any public-record
// row exists, and scene_posts.row_number is NULL for that case. A non-nil row
// that doesn't exist would fail the (game_id, row_number) FK and silently drop
// the post — so prologue callers pass nil, main-event callers pass the row.
func EmitAssetCreated(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	marginalia []dbgen.Marginalium,
	rowNumber *int16,
) {
	EmitAssetCreatedBy(ctx, q, manager, gameID, asset, marginalia, rowNumber, ownBreak(asset.CreatorID))
}

// EmitAssetCreatedBy is EmitAssetCreated with the credited player named
// explicitly, for an asset whose recorded creator isn't the player who made it
// at the table (a peer another player wrote into being; see materializeDraftPeer).
// by.Player is the credited creator: the asset's creator stays the preparer's when
// a Make Demands winner made the step ("At bob's demand, alice created …"), and
// by.ChosenBy is the winner (demand_log.go).
func EmitAssetCreatedBy(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	marginalia []dbgen.Marginalium,
	rowNumber *int16,
	by breaker,
) {
	emitAssetCreated(ctx, q, manager, gameID, asset, marginalia, rowNumber, by, nil)
}

// prologueTile names the tile a Prologue claim took, for the claim's first log line.
type prologueTile struct {
	ID, Name string
}

// EmitPrologueClaimAssetCreated is the first line of a Prologue claim: the tile's own
// asset, with the tile's name leading it, "alice claimed The Paramour and created the
// artifact **Ring**". The tile's name was logged nowhere, and the owner does not want a
// line of its own for it (chat floods), so it rides on this line, which every claim posts
// first, before its cards' makes and takes (Decisions, "Screen anatomy" > "Watching and
// handing off", 2026-12-08). Only recordPrologueChoice calls it: every other asset-creating
// step keeps EmitAssetCreated's wording. The tile's name is plain, by the existing inline-text
// rulings: italic means an asset and nothing else, and game terms and screen names go plain
// (a plan's name in "bob prepared Make Demands …" is unmarked too). The bold in the ruling's
// example is emphasis in the decisions file, not a log mark.
func EmitPrologueClaimAssetCreated(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	marginalia []dbgen.Marginalium,
	tile prologueTile,
) {
	// Prologue posts anchor no row (see EmitAssetCreated).
	emitAssetCreated(ctx, q, manager, gameID, asset, marginalia, nil, ownBreak(asset.CreatorID), &tile)
}

// EmitPrologueSlotAnys is the last line of a Prologue claim that had a slot with no asset: its cards
// that could neither be made nor taken (they were made or moved this round, or the
// claimer already held them), so the claimer gains points on every track
// instead (game/prologue_slots.go). It comes after the claim's makes and takes, so the
// table reads what was made, what was taken, and then what was gained.
func EmitPrologueSlotAnys(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, playerID int64,
	count, points, round int,
	tile prologueTile,
) {
	player := playerDisplayName(ctx, q, playerID)
	body := prologueSlotAnyBody(player, points)
	// Prologue posts anchor no row (see EmitAssetCreated).
	EmitSystemPost(ctx, q, manager, gameID, "prologue.slot_any",
		model.SeverityDefault, body, nil, nil, nil,
		map[string]any{"player_id": playerID, "count": count, "points": points, "round": round, "tile_id": tile.ID})
}

// prologueSlotAnyBody is the line's words: "alice gained no other asset, and N on every track"
// (owner, 2026-12-24, "Points replace ANY: the screens": "other", because the claim's lines above
// it always say the player created the tile's own asset). A claim with two such slots reads the
// same, with the points summed. `points` is what the slots scored: the values file's price for each
// slot's kind, moved or held (game.SlotAnyKind, PointsValues.NoAssetPoints). ANY is no longer a
// thing a player holds, so it is not in the line.
func prologueSlotAnyBody(player string, points int) string {
	return fmt.Sprintf("%s gained no other asset, and %d on every track", player, points)
}

// emitAssetCreated writes the asset.created post. A non-nil claimedTile swaps the
// "<creator> created the" lead for "<creator> claimed <tile> and created the".
func emitAssetCreated(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	marginalia []dbgen.Marginalium,
	rowNumber *int16,
	by breaker,
	claimedTile *prologueTile,
) {
	creator := breakerActor(ctx, q, by)
	lead := "created"
	data := map[string]any{"asset_id": asset.ID, "creator_id": by.Player}
	if claimedTile != nil {
		lead = fmt.Sprintf("claimed %s and created", claimedTile.Name)
		data["tile_id"] = claimedTile.ID
	}
	body := fmt.Sprintf("%s %s the %s %s", creator, lead, asset.AssetType, assetMark(asset.ID, asset.Name))
	if len(marginalia) > 0 {
		quoted := make([]string, 0, len(marginalia))
		for _, m := range marginalia {
			quoted = append(quoted, curlyQuote(m.Text))
		}
		body += fmt.Sprintf(" with marginalia: %s", strings.Join(quoted, ", "))
	}
	EmitSystemPost(ctx, q, manager, gameID, "asset.created",
		model.SeverityDefault, body,
		rowNumber, nil, nil, data)
}

// EmitAssetRenamed writes the Trace asset.renamed post naming both the old and
// new asset name.
func EmitAssetRenamed(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	oldName, newName string,
	actorID int64,
	rowNumber *int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	EmitSystemPost(ctx, q, manager, gameID, "asset.renamed",
		model.SeverityTrace,
		fmt.Sprintf("%s renamed %s to %s", actor, assetMark(asset.ID, oldName), assetMark(asset.ID, newName)),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "editor_id": actorID})
}

// EmitMarginaliaAdded writes the Default marginalia.added post, carrying the
// new text and the asset it's on — new narrative state, often a plan effect.
// rowNumber is nullable for the prologue case — see EmitAssetCreated.
func EmitMarginaliaAdded(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	m dbgen.Marginalium,
	actorID int64,
	rowNumber *int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	EmitSystemPost(ctx, q, manager, gameID, "marginalia.added",
		model.SeverityDefault,
		fmt.Sprintf("%s added marginalia %s to %s", actor, curlyQuote(m.Text), assetMark(asset.ID, asset.Name)),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "marginalia_id": m.ID, "position": m.Position, "author_id": actorID})
}

// EmitMarginaliaEdited writes the Trace marginalia.edited post, carrying the new
// text and the asset it's on.
func EmitMarginaliaEdited(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	m dbgen.Marginalium,
	newText string,
	actorID int64,
	rowNumber *int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	EmitSystemPost(ctx, q, manager, gameID, "marginalia.edited",
		model.SeverityTrace,
		fmt.Sprintf("%s edited marginalia on %s to %s", actor, assetMark(asset.ID, asset.Name), curlyQuote(newText)),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "marginalia_id": m.ID, "position": m.Position, "editor_id": actorID})
}

// EmitMarginaliaTorn writes the marginalia.torn post: Default for a player's own
// tear, Important when it is another player's asset (breakSeverity, on who chose
// the tear). A tear a Make Demands winner chose for the preparer reads "At bob's
// demand, alice tore …" (demand_log.go): the preparer's character tears it, so
// "their own" and the owner's name follow by.Player. Tearing is often
// hostile, so the body names whose marginalia was torn as well as who tore it,
// quotes the torn text, and — unless the tear destroyed the asset — invites the
// owner to narrate how the asset has changed. Pass destroyed so the prompt is
// suppressed when nothing remains to re-describe.
func EmitMarginaliaTorn(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	m dbgen.Marginalium,
	by breaker,
	destroyed bool,
	rowNumber *int16,
) {
	actor := breakerActor(ctx, q, by)
	var body string
	if by.Player == asset.OwnerID {
		body = fmt.Sprintf(
			"%s tore their own marginalia %s on %s",
			actor,
			curlyQuote(m.Text),
			assetMark(asset.ID, asset.Name),
		)
	} else {
		owner := playerDisplayName(ctx, q, asset.OwnerID)
		body = fmt.Sprintf(
			"%s tore %s's marginalia %s on %s",
			actor,
			owner,
			curlyQuote(m.Text),
			assetMark(asset.ID, asset.Name),
		)
	}
	// The sentence ends on the asset's name with a full stop, as the plan-break
	// logs' flavour sentences do (plan_seek_answers_routes.go), whether or not a
	// prompt follows.
	body += "."
	body += brokenAssetPrompt(ctx, q, asset.OwnerID, destroyed)
	EmitSystemPost(ctx, q, manager, gameID, "marginalia.torn",
		breakSeverity(asset.OwnerID, by.ChosenBy), body,
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "marginalia_id": m.ID, "position": m.Position, "torn_by_id": by.Player})
}

// EmitAssetTaken writes the Default asset.taken post for an ownership transfer.
// rowNumber is nullable for the prologue case — see EmitAssetCreated.
func EmitAssetTaken(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	oldOwnerID, newOwnerID int64,
	wasMainCharacter bool,
	rowNumber *int16,
) {
	taker := playerDisplayName(ctx, q, newOwnerID)
	from := playerDisplayName(ctx, q, oldOwnerID)
	EmitSystemPost(ctx, q, manager, gameID, "asset.taken",
		model.SeverityDefault,
		fmt.Sprintf("%s took %s from %s", taker, assetMark(asset.ID, asset.Name), from)+
			mainCharacterNote(ctx, q, wasMainCharacter, oldOwnerID),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "old_owner_id": oldOwnerID, "new_owner_id": newOwnerID})
}

// EmitAssetGiven is EmitAssetTaken for an asset its owner hands over, as a peace asks:
// "alice gave X to bob", the giver being who did it in the story (RULINGS, Make War, owner
// 2027-01-01). Only the words differ: it is the same change of hands, so it keeps the
// asset.taken code and data, and with them the log's blue mark.
func EmitAssetGiven(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	giverID, receiverID int64,
	wasMainCharacter bool,
	rowNumber *int16,
) {
	giver := playerDisplayName(ctx, q, giverID)
	receiver := playerDisplayName(ctx, q, receiverID)
	EmitSystemPost(ctx, q, manager, gameID, "asset.taken",
		model.SeverityDefault,
		fmt.Sprintf("%s gave %s to %s.", giver, assetMark(asset.ID, asset.Name), receiver)+
			mainCharacterNote(ctx, q, wasMainCharacter, giverID),
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "old_owner_id": giverID, "new_owner_id": receiverID})
}

// EmitSecretWritten writes the Default secret.written post for a secret placed
// on an asset's underside. Call it through announceSecret (secrets.go), not
// directly.
//
// The body names the author and the asset and STOPS
// THERE. Secret text must never reach the action log — the log is readable by
// the whole table, so carrying the text would defeat the entire mechanic. This
// is deliberately unlike the asset/marginalia emitters, which do quote their
// text. Naming the asset is public by ruling: a secret's existence and its
// holder are public (Asset.secret_count); only the content is gated.
func EmitSecretWritten(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset dbgen.Asset,
	authorID int64,
	n secretNotice,
) {
	by := n.By
	if by == (breaker{}) {
		by = ownBreak(authorID)
	}
	body := fmt.Sprintf("%s wrote a secret on %s", breakerActor(ctx, q, by), assetMark(asset.ID, asset.Name))
	data := map[string]any{"asset_id": asset.ID, "author_id": authorID}
	EmitSystemPost(ctx, q, manager, asset.GameID, "secret.written",
		model.SeverityDefault, body, n.Row, n.PlanID, nil, data)
}

// EmitSecretRevised writes the Trace secret.revised post: who revised a secret on
// which asset, never the text (owner, 2026-12-12). Trace, with the marginalia
// edits, and "revised" so it isn't read as one.
func EmitSecretRevised(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	asset dbgen.Asset,
	authorID int64,
	rowNumber *int16,
) {
	body := fmt.Sprintf("%s revised a secret on %s",
		playerDisplayName(ctx, q, authorID), assetMark(asset.ID, asset.Name))
	EmitSystemPost(ctx, q, manager, asset.GameID, "secret.revised",
		model.SeverityTrace, body, rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "author_id": authorID})
}

// EmitMainCharacterChanged writes the Default asset.main_character post for a
// promotion (isMainCharacter true) or demotion (false).
func EmitMainCharacterChanged(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	isMainCharacter bool,
	actorID int64,
	rowNumber *int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	body := fmt.Sprintf("%s stepped %s down as main character", actor, assetMark(asset.ID, asset.Name))
	if isMainCharacter {
		body = fmt.Sprintf("%s named %s as their main character", actor, assetMark(asset.ID, asset.Name))
	}
	EmitSystemPost(ctx, q, manager, gameID, "asset.main_character",
		model.SeverityDefault, body,
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "is_main_character": isMainCharacter, "actor_id": actorID})
}

// EmitMainCharacterConscripted writes the post for the "no peers left" escape
// hatch: a player who lost their main character and had no peer to promote
// conscripted a brand new one, at the cost of all their assets becoming
// leveraged. Default severity — it changes board state the table should see.
func EmitMainCharacterConscripted(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	asset dbgen.Asset,
	actorID int64,
	rowNumber *int16,
) {
	actor := playerDisplayName(ctx, q, actorID)
	body := fmt.Sprintf(
		"%s had no peers left and conscripted %s as their new main character — all of their assets are now leveraged",
		actor, assetMark(asset.ID, asset.Name))
	EmitSystemPost(ctx, q, manager, gameID, "asset.main_character",
		model.SeverityDefault, body,
		rowNumber, nil, nil,
		map[string]any{"asset_id": asset.ID, "is_main_character": true, "actor_id": actorID, "conscripted": true})
}

// ── Prologue (opening setup) ───────────────────────────────────────────────────
//
// The prologue builds the starting board. Asset creation, title marginalia, and
// card takes reuse the canonical asset.* / marginalia.* posts (so the opening
// pieces appear in the log identically to mid-game state — closing the raw
// CreateAsset bypass). Laws/rumors and the per-track opening rankings get the
// dedicated emitters below. Phase boundaries ("Prologue begins" / "Main event
// begins") are already emitted by broadcastPhaseChange.

// EmitLawEnacted writes the Default law.enacted post for a law written into the
// public record (its mid-game edit is law.edited).
// The prologue has no public-record row yet (rows 1–13 are created at
// main-event start), and scene_posts.row_number is nullable for exactly this
// "prologue / lobby" case — so these prologue emitters anchor a nil row. A
// non-nil row that doesn't exist would silently fail the (game_id, row_number)
// foreign key and drop the post.
func EmitLawEnacted(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	law dbgen.Law,
) {
	body := fmt.Sprintf("Law enacted: %s", curlyQuote(law.Text))
	if law.SignatoryID != nil {
		body = fmt.Sprintf("%s enacted a law: %s", playerDisplayName(ctx, q, *law.SignatoryID), curlyQuote(law.Text))
	}
	EmitSystemPost(ctx, q, manager, gameID, "law.enacted",
		model.SeverityDefault, body,
		nil, nil, nil,
		map[string]any{"law_id": law.ID, "signatory_id": law.SignatoryID})
}

// EmitRumorCreated writes the Default rumor.created post for a rumor written
// into the public record (its mid-game edit is rumor.edited).
func EmitRumorCreated(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	rumor dbgen.Rumor,
) {
	body := fmt.Sprintf("Rumor spread from unknown source: %s", curlyQuote(rumor.Text))
	if rumor.SourcePlayerID != nil {
		body = fmt.Sprintf(
			"%s spread a rumor: %s",
			playerDisplayName(ctx, q, *rumor.SourcePlayerID),
			curlyQuote(rumor.Text),
		)
	}
	EmitSystemPost(ctx, q, manager, gameID, "rumor.created",
		model.SeverityDefault, body,
		nil, nil, nil,
		map[string]any{"rumor_id": rumor.ID, "source_player_id": rumor.SourcePlayerID})
}

// EmitPrologueTrackRanked writes the Important prologue.track_ranked post fixing
// a track's opening standing. It reads back the persisted rankings so the body
// reflects the final order including dummy slots (rendered "—"). Emitted once
// per track, once the track has resolved.
func EmitPrologueTrackRanked(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	track string,
) {
	cat := modelCategoryForTrack(track)
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return
	}
	names := make(map[int16]string)
	for _, rk := range rankings {
		if rk.Category != cat {
			continue
		}
		// if rk.PlayerID == nil {
		// 	names[rk.Rank] = "—"
		// } else {
		if rk.PlayerID != nil {
			names[rk.Rank] = playerDisplayName(ctx, q, *rk.PlayerID)
		}
	}
	parts := make([]string, 0, 5)
	for rank := int16(1); rank <= 5; rank++ {
		if name, ok := names[rank]; ok {
			parts = append(parts, fmt.Sprintf("%d %s", rank, name))
		}
	}
	EmitSystemPost(ctx, q, manager, gameID, "prologue.track_ranked",
		model.SeverityImportant,
		fmt.Sprintf("Initial %s ranks: %s", shakeUpCategoryTitle(track), strings.Join(parts, " · ")),
		nil, nil, nil,
		map[string]any{"track": track})
}

// EmitPrologueClosingEntered writes the boundary post marking entry into the
// closing step — the prologue's last beat before the main event, once per
// game (called from rankPrologue, once the claim that ends round 3 has ranked all three tracks).
func EmitPrologueClosingEntered(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) {
	EmitSystemPost(ctx, q, manager, gameID, "prologue.closing_entered",
		model.SeverityImportant,
		"The stage is nearly set — the court makes its final preparations.",
		nil, nil, nil, nil)
}

// ── Shake-Up (the endgame climax) ──────────────────────────────────────────────
//
// The Shake-Up runs three category passes (esteem → knowledge → power), each a
// rolling step then a spending step. None of it was logged before; these
// emitters give the climax a full reconstructable trail. Structural events are
// Boundary anchors; a player's roll is Default (routine gather); announcing/
// adjusting a spend is the bidding chatter (Default); the committed
// spend is the Important outcome and carries the concrete effect in its body
// and structured system_data (rather than re-firing the generic asset.* posts,
// which would drop the shake-up framing and the token cost).

// shakeUpCategoryTitle capitalizes a shake-up category string ("esteem" →
// "Esteem") for display, reusing categoryTitle's logic.
func shakeUpCategoryTitle(category string) string {
	return categoryTitle(model.RankingCategory(category))
}

// EmitShakeUpCategory writes the Boundary post marking the move to a new
// category pass within the Shake-Up, with that act's one-line flavor hook.
//
// No mark in the body (adr/LOG_MARKS_PLAN.md rule 3). Both this and
// EmitShakeUpEnded render through `.boundary`'s line–label–line treatment,
// which has no mark slot by design — the flanking rules are the whole visual
// statement. The scales character these used to carry wasn't a shake-up mark
// anyway; it was the ranking one, borrowed.
func EmitShakeUpCategory(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64, category string) {
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.category",
		model.SeverityBoundary,
		fmt.Sprintf("Shake-Up — %s", shakeUpCategoryTitle(category)),
		nil, nil, nil,
		map[string]any{"category": category})
}

// EmitShakeUpEnded writes the Boundary post that closes the Shake-Up (and with
// it the game) after the power pass completes.
func EmitShakeUpEnded(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64) {
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.ended",
		model.SeverityBoundary,
		"The Shake-Up is complete — the game has ended.",
		nil, nil, nil, nil)
}

// EmitShakeUpRolled writes the Default post for one player's category roll,
// which gathers them that many spending tokens — an endgame outcome players
// need in the record. diceCount is how many dice were rolled (base +
// leveraged); total is their resulting pool. roll_id is for the line's "See
// the dice", which opens the roll's sheet, and for the roller's own line to
// keep the result back until then (frontend lib/roll/rollLine.ts).
func EmitShakeUpRolled(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID, playerID, rollID int64,
	diceCount, result, total int16,
	category string,
) {
	name := playerDisplayName(ctx, q, playerID)
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.rolled",
		model.SeverityDefault,
		fmt.Sprintf("%s rolled %d dice → %d distinct faces → %d %s tokens (pool: %d)",
			name, diceCount, result, result, shakeUpCategoryTitle(category), total),
		nil, nil, nil,
		map[string]any{
			"roll_id": rollID, "player_id": playerID, "dice_count": diceCount, "result": result,
			"total": total, "category": category,
		})
}

// shakeUpOptionPhrase turns an option's static Description ("Take a peer
// asset.") into an inline phrase ("Take a peer asset") for log bodies.
func shakeUpOptionPhrase(description string) string {
	return strings.TrimSuffix(strings.TrimSpace(description), ".")
}

// EmitShakeUpAnnounced writes the Default post for an opened (announced) spend.
// optionPhrase is the human label; targetClause is the pre-built " — …" tail
// naming what the spend is aimed at (the owner's asset, the marginalia to tear,
// the title being claimed — all public, and exactly what the other players are
// deciding whether to bid against), or "" for options with no target.
func EmitShakeUpAnnounced(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend dbgen.ShakeUpSpend,
	optionPhrase, targetClause string,
) {
	name := playerDisplayName(ctx, q, spend.PlayerID)
	body := fmt.Sprintf("%s announces a Shake-Up spend: %s%s", name, optionPhrase, targetClause)
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.spend_announced",
		model.SeverityDefault, body,
		nil, nil, nil,
		map[string]any{"spend_id": spend.ID, "player_id": spend.PlayerID, "option_key": spend.OptionKey})
}

// EmitShakeUpBegan writes the Default post for the Shake-Up's opening act:
// before the first roll every player refreshes whatever they leveraged over the
// thirteen rows (SHAKEUP_RULES.md). refreshed is the set of assets that were
// leveraged at that moment; the line groups them by owner so the table sees
// whose board changed. Without it the assets silently flip back, and the only
// trace of the Shake-Up starting is the category boundary.
func EmitShakeUpBegan(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	refreshed []dbgen.Asset,
) {
	var owners []int64
	byOwner := map[int64][]string{}
	ids := make([]int64, 0, len(refreshed))
	for _, a := range refreshed {
		if _, seen := byOwner[a.OwnerID]; !seen {
			owners = append(owners, a.OwnerID)
		}
		byOwner[a.OwnerID] = append(byOwner[a.OwnerID], assetMark(a.ID, a.Name))
		ids = append(ids, a.ID)
	}
	body := "The thirteen rows are done. Everyone takes stock before the Shake-Up"
	if len(owners) == 0 {
		body += "; no asset was leveraged."
	} else {
		parts := make([]string, 0, len(owners))
		for _, oid := range owners {
			parts = append(parts, fmt.Sprintf("%s refreshed %s",
				playerDisplayName(ctx, q, oid), joinWithAnd(byOwner[oid])))
		}
		body += " and refreshes what was leveraged: " + strings.Join(parts, "; ") + "."
	}
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.began",
		model.SeverityDefault, body,
		nil, nil, nil,
		map[string]any{"refreshed_asset_ids": ids})
}

// EmitFocusPassed writes the Trace post for the focus marker moving to the next
// player (PassFocus and the automatic pass after a turn's action). Trace: the
// marker's position is always on screen, but the move itself — who passed it,
// to whom — is part of the record a reader reconstructing the turn order needs.
// skipped names the players the rotation passed over for having no peers, so a
// reader can tell a skipped turn from a missed one.
func EmitFocusPassed(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game dbgen.Game,
	fromID, toID int64,
	skipped []int64,
) {
	if fromID == toID {
		return
	}
	from := playerDisplayName(ctx, q, fromID)
	to := playerDisplayName(ctx, q, toID)
	body := fmt.Sprintf("%s passes the focus to %s.", from, to)
	data := map[string]any{"from_player_id": fromID, "to_player_id": toID}
	if len(skipped) > 0 {
		names := make([]string, len(skipped))
		for i, id := range skipped {
			names[i] = playerDisplayName(ctx, q, id)
		}
		body = fmt.Sprintf("%s passes the focus to %s, skipping %s (no peers left).", from, to, joinWithAnd(names))
		data["skipped_player_ids"] = skipped
	}
	EmitSystemPost(ctx, q, manager, game.ID, "scene.focus_passed",
		model.SeverityTrace, body,
		logRow(game), nil, nil, data)
}

// shakeUpPickPhrase words one revealed pick for the round's log line: "raises by 2",
// "lowers by 1 and counteracts up to 1 raise", "lets it stand".
func shakeUpPickPhrase(p model.ShakeUpPickView) string {
	var parts []string
	if p.Raise > 0 {
		parts = append(parts, fmt.Sprintf("raises by %d", p.Raise))
	}
	if p.Lower > 0 {
		parts = append(parts, fmt.Sprintf("lowers by %d", p.Lower))
	}
	if p.Counter > 0 {
		against := "raise"
		if p.CounterAgainst == "lowers" {
			against = "lower"
		}
		if p.Counter > 1 {
			against += "s"
		}
		parts = append(parts, fmt.Sprintf("counteracts up to %d %s", p.Counter, against))
	}
	if len(parts) == 0 {
		return "lets it stand"
	}
	return strings.Join(parts, " and ")
}

// EmitShakeUpRound writes the Default post for a resolved reaction round: every pick, revealed
// together, and where the cost now stands. One line per round (owner, 2026-12-03, DECISIONS
// "Reacting to a Shake-Up spend"). "Round N:" appears only once a second round opens, so the
// word is absent from a spend that closes after one (nextRound false and round 1). A token
// that took no effect is explained only when that happens ("never spent", not a refund: the
// pick spent only what took effect), so a round where every offer was spent says nothing about
// it.
//
// Default, not Trace: the round is the cause of the outcome ("alice abandons X" after a raise
// would read with the reason invisible), and each round has burned tokens on both sides before
// another opens, so the volume is bounded by the rules. The row anchor is nil, as for every
// Shake-Up post.
func EmitShakeUpRound(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend dbgen.ShakeUpSpend,
	round model.ShakeUpRoundView,
	nextRound bool,
) {
	spender := playerDisplayName(ctx, q, spend.PlayerID)
	picks := make([]string, 0, len(round.Picks))
	var unspent []string
	data := make([]map[string]any, 0, len(round.Picks))
	for _, p := range round.Picks {
		name := playerDisplayName(ctx, q, p.PlayerID)
		picks = append(picks, name+" "+shakeUpPickPhrase(p))
		if p.Spent != nil && p.Kept > 0 {
			offered := *p.Spent + p.Kept
			if *p.Spent == 0 {
				unspent = append(
					unspent,
					fmt.Sprintf("%s offered %d; none took effect, so %s", name, offered, neverSpent(name, p.Kept)),
				)
			} else {
				// The share that took effect is split evenly across the offers, so which of
				// the tokens counted is not something to name: say the share and what was left.
				unspent = append(
					unspent,
					fmt.Sprintf(
						"%s offered %d; what took effect was shared evenly, so %s",
						name,
						offered,
						neverSpent(name, p.Kept),
					),
				)
			}
		}
		spent := int16(0)
		if p.Spent != nil {
			spent = *p.Spent
		}
		data = append(data, map[string]any{"player_id": p.PlayerID, "move": p.Move, "spent": spent})
	}
	// A round resolves only when its last pick is in, so it always has at least one pick.
	body := "Reactions to " + spender + "'s spend are revealed: " + strings.Join(picks, "; ") + "."
	if round.Round > 1 || nextRound {
		body = fmt.Sprintf("Round %d: ", round.Round) + body
	}
	cost := int(spend.BaseCost) + int(round.EndExtra)
	tokens := "tokens"
	if cost == 1 {
		tokens = "token"
	}
	if round.EndExtra == round.StartExtra {
		body += fmt.Sprintf(" The cost stays at %d %s.", cost, tokens)
	} else {
		body += fmt.Sprintf(" The cost is now %d %s.", cost, tokens)
	}
	if len(unspent) > 0 {
		body += " " + strings.Join(unspent, "; ") + "."
	}
	if nextRound {
		body += " Tokens were spent on both sides, so another round begins."
	}
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.round",
		model.SeverityDefault, body,
		nil, nil, nil,
		map[string]any{
			"spend_id": spend.ID, "round": round.Round,
			"start_extra": round.StartExtra, "end_extra": round.EndExtra,
			"next_round": nextRound, "picks": data,
		})
}

// EmitShakeUpCommitted writes the Important outcome post for a committed spend.
// The effect appliers build the descriptive body (which names the concrete
// change and the final token cost) and pass effect-specific fields in extra;
// the base spend fields are merged in here.
func EmitShakeUpCommitted(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
	body string,
	extra map[string]any,
) {
	data := map[string]any{
		"spend_id":   spend.ID,
		"player_id":  spend.PlayerID,
		"option_key": spend.OptionKey,
		"final_cost": finalCost,
	}
	maps.Copy(data, extra)
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.committed",
		model.SeverityImportant, body,
		nil, nil, nil, data)
}

// EmitShakeUpAbandoned writes the Important outcome post for a spend that
// closed without applying its effect (ADR-008 "pay or abandon") — either the
// chooser declined a raised cost they could afford, or the raise exceeded
// their pool and abandonment was forced. Every outcome must be reconstructable
// from the log, even "nothing happened": the base token and every adjuster
// token stayed burned, but no mechanical effect occurred.
func EmitShakeUpAbandoned(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
	optionPhrase string,
	forced bool,
) {
	name := playerDisplayName(ctx, q, spend.PlayerID)
	var body string
	if forced {
		body = fmt.Sprintf(
			"%s could not afford the raised cost (%d tokens) to %s — the spend is abandoned, tokens lost",
			name, finalCost, optionPhrase)
	} else {
		body = fmt.Sprintf(
			"%s abandons the raised spend to %s (cost would have been %d tokens) — tokens lost, no effect",
			name, optionPhrase, finalCost)
	}
	EmitSystemPost(ctx, q, manager, gameID, "shake_up.abandoned",
		model.SeverityImportant, body,
		nil, nil, nil,
		map[string]any{
			"spend_id":   spend.ID,
			"player_id":  spend.PlayerID,
			"option_key": spend.OptionKey,
			"final_cost": finalCost,
			"forced":     forced,
		})
}

// neverSpent words the tokens a Shake-Up pick offered that took no effect, named by whose they
// were: "1 of bob's was never spent".
func neverSpent(name string, n int16) string {
	if n == 1 {
		return fmt.Sprintf("1 of %s's was never spent", name)
	}
	return fmt.Sprintf("%d of %s's were never spent", n, name)
}
