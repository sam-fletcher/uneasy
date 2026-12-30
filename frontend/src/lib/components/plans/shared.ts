// Shared constants, parsers, and helpers for plan components.
import type { Plan, Player, Asset, PlanType, ResolutionData, RankingCategory } from '#lib/api/index.js';
import { isBlankAsset } from '#lib/assets/assetRisk.js';
import { PREPARER_SLOT, possessiveSlot } from '#lib/slotText.js';

/** Static row delay per plan, mirroring each handler's `PlanMetadata.Delay`
 * (handler/plan_*.go). A plan prepared on row N resolves on row N + delay.
 * `-1` marks the three variable-delay plans — Make Demands, Make War, and
 * Clandestinely Liaise — whose delay is only known after prep (target plan /
 * dice reveal), so the grid shows an icon for them instead of a number. */
export const PLAN_DELAY: Record<PlanType, number> = {
	make_demands: -1,
	propose_decree: 4,
	exchange_courtiers: 5,
	make_war: -1,
	spread_propaganda: 3,
	spread_rumors: 4,
	propose_duel: 5,
	host_festivity: 6,
	make_introductions: 3,
	seek_answers: 4,
	chronicle_histories: 5,
	clandestinely_liaise: -1,
};

/** The last row of the public record — `publicRecordRowCount` server-side. A
 *  plan that would land past it cannot be placed: under a Smooth Landing it may
 *  not be prepared at all, and under an Explosive Finale it is clamped onto this
 *  row, spending the preparer's one bonus plan. */
export const FINAL_ROW = 13;

/**
 * Whether this player has already used their one Explosive Finale plan.
 * Mirrors the server's CountFinaleBonusPlans exactly — the slot is derived from
 * plans, never from a flag on the player, so a spend is always attributable to
 * the plan that made it.
 */
export function finaleSlotSpent(plans: Plan[], preparerID: number | null): boolean {
	if (preparerID == null) return false;
	return plans.some((p) => p.preparer_id === preparerID && p.is_finale_bonus && p.status !== 'cancelled');
}

/** Display order within each track column (top → bottom). */
export const TRACK_ORDER: Record<RankingCategory, PlanType[]> = {
	power: ['make_demands', 'propose_decree', 'exchange_courtiers', 'make_war'],
	knowledge: ['make_introductions', 'seek_answers', 'chronicle_histories', 'clandestinely_liaise'],
	esteem: ['spread_propaganda', 'spread_rumors', 'propose_duel', 'host_festivity'],
};

export const PLAN_SHORT: Record<PlanType, string> = {
	exchange_courtiers: 'Exchange Courtiers',
	make_introductions: 'Make Introductions',
	spread_propaganda: 'Spread Propaganda',
	seek_answers: 'Seek Answers',
	spread_rumors: 'Spread Rumors',
	chronicle_histories: 'Chronicle Histories',
	propose_decree: 'Propose Decree',
	clandestinely_liaise: 'Clandestinely Liaise',
	propose_duel: 'Propose Duel',
	host_festivity: 'Host Festivity',
	make_war: 'Make War',
	make_demands: 'Make Demands',
};

export interface PlanChoiceOption {
	key: string;
	label: string;
	/** One-line consequence, rendered under the title in card mode. */
	desc?: string;
	/** `desc` as a watcher's copy draws it, where `desc` says what "you" gain: a slot names who
	 * that is (design principle 10). */
	copyDesc?: string;
	/** Viewer-neutral wording for read-only summaries of a pick (the label may
	 * address the picker as "you", or hold a slot). Falls back to `label`. */
	summary?: string;
	/**
	 * Outcome level (e.g. 0/1/2 for makes, 1/2/3 for mars). When set, the
	 * picker renders a signed badge ("+1", "−2") and the parent may gate it
	 * against the dice margin via disabledKeys. Omit for level-less options.
	 */
	level?: number;
}

// A fact about the preparer in an option's words is a slot: the picker draws it with a name
// that reads "your" to them (<SlotText reader>, design principle 10).
const PREPARERS = possessiveSlot(PREPARER_SLOT);

export const MAKE_OPTIONS: Partial<Record<PlanType, PlanChoiceOption[]>> = {
	exchange_courtiers: [
		{
			key: 'messy',
			level: 0,
			label: 'Messy',
			desc: `The target will break one of ${PREPARERS} assets.`,
		},
		{ key: 'legal', level: 1, label: 'Legal', desc: 'Everything went according to plan.' },
		{ key: 'conspiracy', level: 2, label: 'Conspiracy', desc: 'The peer was in on it from the start.' },
	],
	make_introductions: [{ key: 'peers_arrive', label: 'Peers arrive — add marginalia to each new peer' }],
	spread_propaganda: [{ key: 'create_artifact', label: 'Create an artifact representing the societal shift' }],
};

export const MAR_OPTIONS: Partial<Record<PlanType, PlanChoiceOption[]>> = {
	exchange_courtiers: [
		{ key: 'fair_trade', level: 1, label: 'A Fair Trade', desc: 'The offered trade goes through anyway.' },
		{
			key: 'riposte',
			level: 2,
			label: 'Riposte',
			desc: 'They may break the requested peer first, then you take it.',
			copyDesc: 'They may break the requested peer first, then {target} takes it.',
		},
		{
			key: 'forfeit',
			level: 3,
			label: 'Forfeit',
			desc: 'You take the requested peer.',
			copyDesc: '{Target} takes the requested peer.',
		},
	],
	// Make Introductions mar is per-peer (other_retinue / broken_arrival /
	// delayed / broken_journey) and rendered directly in MakeIntroductionsPanel,
	// not via the flat MakeMarPicker — so it has no entry here.
	spread_propaganda: [
		{
			key: 'give_peer',
			label: `A peer leaves ${PREPARERS} retinue (give to another player)`,
			summary: "A peer leaves the preparer's retinue (given to another player)",
		},
		{
			key: 'lay_low',
			label: `Keep ${PREPARERS} head down — next plan cannot involve esteem`,
			summary: 'The preparer keeps their head down — their next plan cannot involve esteem',
		},
		{
			key: 'break_self',
			label: `Word of ${PREPARERS} laughable ideas gets around — break one of ${PREPARERS} assets`,
			summary: "Word of the preparer's laughable ideas gets around — they break one of their own assets",
		},
		{ key: 'counter_prop', label: 'The top interferer may spread their own propaganda now, or decline' },
	],
};

// ── Resolution data parser ────────────────────────────────────────────────

/** Parse plan.resolution_data into the typed ResolutionData shape. Returns
 * an empty object if the field is null or the JSON is malformed. */
export function parseResolutionData(plan: Plan | null | undefined): ResolutionData {
	if (!plan?.resolution_data) return {};
	try {
		return JSON.parse(plan.resolution_data) as ResolutionData;
	} catch {
		return {};
	}
}

/** Whether the plan's make/mar choice has been made, even with no picks.
 * Mirrors ResolutionData.ChoicesCommitted in game/plan.go; rows stored before
 * the markers existed fall back on a non-empty make_mar_choices. */
export function choicesCommitted(rd: ResolutionData): boolean {
	return (rd.make_mar_choices ?? []).length > 0 || !!rd.choice_submitted || !!rd.choice_auto_applied;
}

// ── Make Demands helpers ──────────────────────────────────────────────────

/** The four draft options drafted by demander + target preparer after a made
 * demand. Each maps to a piece of cross-cutting authority over the target
 * plan's resolution. Match game.DemandOption* in uneasy/game/demands.go. */
export type DemandOption = 'control_leverage' | 'keep_or_change_target' | 'keep_assets' | 'perform_steps';

export const DEMAND_OPTION_LABELS: Record<DemandOption, string> = {
	control_leverage: 'Control leverage — leverage the target preparer’s assets onto their roll',
	keep_or_change_target: 'Keep or change target — re-aim the target plan',
	keep_assets: 'Keep assets — receive any assets the target plan would have given the preparer',
	perform_steps: 'Perform steps — submit the target plan’s make/mar choice in their place',
};

export const DEMAND_OPTIONS: DemandOption[] = [
	'control_leverage',
	'keep_or_change_target',
	'keep_assets',
	'perform_steps',
];

export type DemandWinners = Partial<Record<DemandOption, number>>;

/**
 * Whether a demand target of this plan type resolves through a dice roll of
 * its *preparer's own* — the thing the control_leverage option attaches to.
 * Three types have none, so that option simply drew a dud there: Host
 * Festivity's rolls all belong to guests, Propose Duel's final roll is built
 * from accumulated bout dice, and Clandestinely Liaise never rolls.
 *
 * Mirrors `mdTargetHasPreparerRoll` in handler/demands.go, which is the
 * authority — the server 409s these. This copy exists only so the winner reads
 * "this option is inert here" instead of hitting an error; keep them in
 * lockstep.
 */
export function targetHasPreparerRoll(planType: PlanType): boolean {
	return planType !== 'host_festivity' && planType !== 'propose_duel' && planType !== 'clandestinely_liaise';
}

/** Target types that carry something a keep_or_change_target winner can
 * redirect: a player and/or an asset (Exchange Courtiers, Spread Rumors, Propose
 * Duel, Clandestinely Liaise). Every other type has no aim to change. Mirrors
 * `demandRetargetPlans` in handler/demands.go, which is the authority; a Go test
 * (handler/demands_retargetable_test.go) fails if the two lists differ. On every other plan
 * the option is a plain dud: no roll-hold and no retarget form. */
const RETARGETABLE: ReadonlySet<PlanType> = new Set<PlanType>([
	'exchange_courtiers',
	'spread_rumors',
	'propose_duel',
	'clandestinely_liaise',
]);

/** Whether a duel or liaison has begun its first step, so its aim can no longer
 * change. Mirrors `demandAimLocked` in handler/demands.go, with one gap: a stake
 * the viewer cannot see (the opponent's, hidden until both commit) is only known
 * to the server, which answers 409. `ownStakeLaid` covers the viewer's own. A
 * plan that has not started resolving has no phase yet, which means "not begun". */
export function demandAimLocked(plan: Plan, ownStakeLaid = false): boolean {
	const rd = parseResolutionData(plan);
	if (plan.plan_type === 'propose_duel') {
		const d = rd.duel;
		return (
			d != null &&
			(ownStakeLaid ||
				(!!d.phase && d.phase !== 'setup') ||
				d.preparer_champion_declared === true ||
				d.target_champion_declared === true)
		);
	}
	if (plan.plan_type === 'clandestinely_liaise') {
		const l = rd.liaise;
		return l != null && !!l.phase && l.phase !== 'together_at_last';
	}
	return false;
}

/** The Make Demands winner a duel or liaison is waiting on before its first step
 * (they have not yet settled the aim), or null. Mirrors the hold in
 * `pendingDemandRetargetChooser` (handler/demands.go). */
export function pendingAimSettler(plan: Plan, allPlans: Plan[]): number | null {
	if (!aimSettlesFirst(plan.plan_type) || plan.status !== 'resolving' || demandAimLocked(plan)) return null;
	const demand = activeDemandAgainst(plan, allPlans);
	const winner = demand ? demandWinnersFromPlan(demand).keep_or_change_target : undefined;
	if (winner == null || winner === plan.preparer_id) return null;
	return parseResolutionData(plan).demand_retarget_finalized === true ? null : winner;
}

/** Whether keep_or_change_target does anything on a plan of this type. */
export function targetIsRetargetable(planType: PlanType): boolean {
	return RETARGETABLE.has(planType);
}

/** Retargetable plans with no roll of the preparer's to hold: their Make Demands
 * winner settles the aim before the plan's first step, and the form closes after.
 * Mirrors `demandAimSettlesFirst` in handler/demands.go. */
export function aimSettlesFirst(planType: PlanType): boolean {
	return planType === 'propose_duel' || planType === 'clandestinely_liaise';
}

/** Target types that award their preparer no asset, so keep_assets has nothing
 * to redirect. Mirrors the note in plan_chronicle_histories.go (Seek Answers
 * awards nothing either). */
const AWARDS_NO_ASSETS: ReadonlySet<PlanType> = new Set<PlanType>(['seek_answers', 'chronicle_histories']);

/**
 * Why a draft option would do nothing against a target plan of this type, or
 * null when it does something. The rules expect the options to land unevenly, so
 * "inert" is a legitimate outcome — this only lets the drafter see it before
 * spending a pick. The server accepts any unpicked option, because the last pick
 * is forced and must always be takeable; the draft picker blocks an inert card
 * while a live one remains (`draftOptionViews`), with this reason on the card.
 * The control_leverage case mirrors `mdTargetHasPreparerRoll` (handler/demands.go).
 */
export function demandOptionInertReason(opt: DemandOption, planType: PlanType): string | null {
	const target = PLAN_SHORT[planType];
	switch (opt) {
		case 'control_leverage':
			return targetHasPreparerRoll(planType)
				? null
				: `${target} has no dice roll of its preparer’s own to leverage into.`;
		case 'keep_or_change_target':
			return RETARGETABLE.has(planType) ? null : `${target} isn’t aimed at anything a demand could redirect.`;
		case 'keep_assets':
			return AWARDS_NO_ASSETS.has(planType) ? `${target} gives its preparer no assets to keep.` : null;
		default:
			return null;
	}
}

export interface DraftOptionView {
	option: DemandOption;
	/** Why it would do nothing against this target; null when it would do something. */
	reason: string | null;
	/** Greyed out and not pickable. Only when a live option is still on offer —
	 * otherwise the drafter is stuck choosing among duds and none may be blocked. */
	disabled: boolean;
}

/** The pick after tapping a card: a blocked card is ignored, so a live pick
 * already made is never silently cleared. */
export function pickAfterTap(current: DemandOption | null, tapped: DraftOptionView): DemandOption | null {
	return tapped.disabled ? current : tapped.option;
}

/** The options still on offer, each with its inert reason and whether it is
 * blocked right now. */
export function draftOptionViews(remaining: DemandOption[], planType: PlanType): DraftOptionView[] {
	const reasons = remaining.map((o) => demandOptionInertReason(o, planType));
	const anyLive = reasons.some((r) => r == null);
	return remaining.map((option, i) => ({
		option,
		reason: reasons[i],
		disabled: anyLive && reasons[i] != null,
	}));
}

/** Decode a demand plan's draft picks into a winners map (option → playerID).
 * Returns an empty map if the draft is incomplete. */
export function demandWinnersFromPlan(demand: Plan): DemandWinners {
	const choices = parseResolutionData(demand).make_demands?.draft_choices ?? [];
	const winners: DemandWinners = {};
	for (const c of choices) {
		if (DEMAND_OPTIONS.includes(c.option as DemandOption)) {
			winners[c.option as DemandOption] = c.player_id;
		}
	}
	return winners;
}

/** IDs of every plan that already holds its one demand slot, so it can't be
 * demanded against again. Mirrors `mdDemandBlocksTarget` in
 * handler/plan_make_demands.go — a RESOLVED demand still holds the slot; only a
 * cancelled one ("the plan never came together") releases it. Keep the two in
 * lockstep: the server rejects the prepare and the DB's uq_one_demand_per_target
 * index backs it, so anything this list misses becomes a failed submit. */
export function demandedPlanIDs(allPlans: Plan[]): Set<number> {
	const taken = new Set<number>();
	for (const p of allPlans) {
		if (p.plan_type !== 'make_demands') continue;
		if (p.targeted_plan_id == null) continue;
		if (p.status === 'cancelled') continue;
		taken.add(p.targeted_plan_id);
	}
	return taken;
}

/** Find the resolved+made Make Demands plan (if any) targeting the given
 * plan. There is at most one such demand per target per backend invariant. */
export function activeDemandAgainst(plan: Plan, allPlans: Plan[]): Plan | null {
	for (const p of allPlans) {
		if (p.plan_type !== 'make_demands') continue;
		if (p.targeted_plan_id !== plan.id) continue;
		if (p.status !== 'resolved' || p.result !== 'make') continue;
		return p;
	}
	return null;
}

/** The step label each Make Demands form opens with (its sub-heading), and which the roll's notice
 *  names. One definition, so the notice points at the words the form actually shows. */
export const DEMAND_FORM_LABELS = {
	control_leverage: 'Leverage on the roll',
	keep_or_change_target: 'Keep or change the target',
} as const satisfies Partial<Record<DemandOption, string>>;

/**
 * The Make Demands decisions `viewerID` still owes before this plan's open roll can
 * resolve: control_leverage (how many of the preparer's assets go onto the roll) and
 * keep_or_change_target (keep or re-aim the plan). A winner holds the roll until they
 * have decided, and the server refuses their Ready until then. Empty when the viewer
 * holds nothing, is the plan's own preparer (no hand-off), has already decided, or the
 * option is a dud here. The caller adds "and the roll is open", which the plan doesn't say.
 *
 * Mirrors `pendingDemandRollBlockers` in handler/demands.go, which is the authority:
 * the plans whose aim settles before their first step (a duel, a liaison) hold no roll.
 */
export function heldRollDecisions(plan: Plan, allPlans: Plan[], viewerID: number | null): DemandOption[] {
	if (viewerID == null || viewerID === plan.preparer_id) return [];
	const demand = activeDemandAgainst(plan, allPlans);
	if (!demand) return [];
	const winners = demandWinnersFromPlan(demand);
	const rd = parseResolutionData(plan);
	const held: DemandOption[] = [];
	if (winners.control_leverage === viewerID && targetHasPreparerRoll(plan.plan_type) && !rd.demand_leverage_finalized) {
		held.push('control_leverage');
	}
	if (
		winners.keep_or_change_target === viewerID &&
		targetIsRetargetable(plan.plan_type) &&
		!aimSettlesFirst(plan.plan_type) &&
		!rd.demand_retarget_finalized
	) {
		held.push('keep_or_change_target');
	}
	return held;
}

/**
 * The two Make Demands redirects that change who a plan's copy should name, worked out
 * once so no panel works them out for itself:
 *
 *  - `deciderID` — who makes the preparer's post-roll choices: the perform_steps winner
 *    of a made Make Demands against the plan, else the preparer. Mirrors
 *    `actsForPreparer` / `performStepsWinner` (handler/plan_access.go, handler/demands.go),
 *    the authority: the server 403s anyone else, so a panel that gates its forms on the
 *    preparer alone strands a winner-driven plan.
 *  - `recipientID` — who receives what the plan would give its preparer (a peer, an
 *    artifact, a resource, a gift, stakes): the keep_assets winner, else the preparer.
 *    Mirrors `AssetRecipientForPlan` (handler/demands.go), which also asks the demand
 *    against the plan that set this one in motion (`keeperDemand`).
 *
 * The two are different players whenever the demand split them, and either may be the
 * preparer. So a line that names who acts must not say "you" to a stand-in for the
 * preparer, and a line that names who gets something must not say "the preparer" when a
 * keep_assets winner gets it. Use this wherever a panel names either, and render the
 * line both ways in a test (`standInFixture.ts`).
 *
 * Derived from the plans list rather than read from the demand overlay's bindable, so it
 * holds on first render.
 */
export function planActors(plan: Plan, allPlans: Plan[]): { deciderID: number; recipientID: number } {
	const demand = activeDemandAgainst(plan, allPlans);
	const winners = demand ? demandWinnersFromPlan(demand) : {};
	const kept = keeperDemand(plan, allPlans);
	return {
		deciderID: winners.perform_steps || plan.preparer_id,
		recipientID: (kept && demandWinnersFromPlan(kept).keep_assets) || plan.preparer_id,
	};
}

/** The Host Festivity paused on `duel`, or null for a duel prepared in the ordinary way.
 *  Mirrors `hfFestivityAwaitingDuel` (handler/plan_host_festivity_availability.go). */
function festivityAwaiting(duel: Plan, allPlans: Plan[]): Plan | null {
	if (duel.plan_type !== 'propose_duel') return null;
	return (
		allPlans.find(
			(p) =>
				p.plan_type === 'host_festivity' &&
				p.status === 'resolving' &&
				parseResolutionData(p).festivity?.pending_duel_plan_id === duel.id,
		) ?? null
	);
}

/**
 * The demand whose keep_assets winner receives what `plan` would give its preparer.
 * It is the demand against the plan itself, except where another plan set this one in
 * motion (RULINGS, Make Demands, "Keep-assets follows"): a duel whose preparer is
 * hosting the festivity it was fought at asks the festivity's (`pduelTaker`,
 * handler/plan_propose_duel.go).
 * Only the recipient follows: the decider and the other two draws stay with `plan`.
 */
function keeperDemand(plan: Plan, allPlans: Plan[]): Plan | null {
	const festivity = festivityAwaiting(plan, allPlans);
	if (festivity && festivity.preparer_id === plan.preparer_id) return activeDemandAgainst(festivity, allPlans);
	return activeDemandAgainst(plan, allPlans);
}

/**
 * The demand whose keep_assets winner takes something from the player it would
 * have gone to, or null when nothing is redirected. For a duel's claim pass which
 * way it went (`claim`): the stakes go to the preparer's side on a make and to the
 * challenged player on a mar, and a host who wins at their own festivity is
 * gaining by the festivity, so its demand decides either way; a guest's winnings
 * never move. Mirrors `pduelTaker` (handler/plan_propose_duel.go).
 */
export function keptDemand(plan: Plan, allPlans: Plan[], claim?: 'make' | 'mar'): Plan | null {
	let gainerID: number | null = plan.preparer_id;
	let demand: Plan | null;
	if (claim) {
		gainerID = claim === 'make' ? plan.preparer_id : plan.target_player_id;
		const festivity = festivityAwaiting(plan, allPlans);
		if (festivity && festivity.preparer_id === gainerID) demand = activeDemandAgainst(festivity, allPlans);
		else demand = claim === 'make' ? activeDemandAgainst(plan, allPlans) : null;
	} else demand = keeperDemand(plan, allPlans);
	const keeperID = demand && demandWinnersFromPlan(demand).keep_assets;
	return keeperID && keeperID !== gainerID ? demand : null;
}

/** Who receives the stakes a duel's victor takes. Who *picks* them is unchanged:
 *  the decider on a make, the challenged player on a mar. */
export function duelTakerID(duel: Plan, allPlans: Plan[], outcome: 'make' | 'mar'): number | null {
	const demand = keptDemand(duel, allPlans, outcome);
	const victorID = outcome === 'make' ? duel.preparer_id : duel.target_player_id;
	return (demand && demandWinnersFromPlan(demand).keep_assets) || victorID;
}

/** Who drives a plan's resolution steps: `planActors(...).deciderID`. */
export function resolutionActorID(plan: Plan, allPlans: Plan[]): number {
	return planActors(plan, allPlans).deciderID;
}

// ── Generic helpers ───────────────────────────────────────────────────────

export function playerName(players: Player[], id: number | null): string {
	if (id == null) return '?';
	return players.find((p) => p.id === id)?.display_name ?? '?';
}

export function assetName(assets: Asset[], id: number | null): string {
	if (id == null) return '?';
	return assets.find((a) => a.id === id)?.name ?? '?';
}

/** Intact marginalia across all of a player's non-destroyed assets. */
export function intactMarginalia(assets: Asset[], ownerID: number | null) {
	if (ownerID == null) return [];
	return assets
		.filter((a) => a.owner_id === ownerID && !a.is_destroyed)
		.flatMap((a) =>
			(a.marginalia ?? []).filter((m) => !m.is_torn).map((m) => ({ ...m, assetName: a.name, assetID: a.id })),
		);
}

/**
 * Non-destroyed assets that still have at least one untorn marginalia.
 * Used everywhere AssetCardSelectable's marginalia-pick mode renders a
 * card per parent asset. Optional `ownerID` narrows to a single owner.
 *
 * Prefer {@link breakableAssets} for break-target pickers — a blank asset is a
 * valid break target even though it has no marginalia to name.
 */
export function assetsWithIntactMarginalia(assets: Asset[], ownerID?: number | null): Asset[] {
	return assets.filter(
		(a) =>
			!a.is_destroyed && (ownerID == null || a.owner_id === ownerID) && (a.marginalia ?? []).some((m) => !m.is_torn),
	);
}

/**
 * Non-destroyed assets a break could land on: those with an untorn marginalia
 * to tear, plus blank ones (no marginalia at all), where the break destroys the
 * asset outright — see adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md (D3). Optional
 * `ownerID` narrows to a single owner.
 *
 * The only asset this excludes is one whose marginalia are all torn, which no
 * live game holds: the last tear destroys.
 *
 * Backend mirror: handler/asset_effects.go:assetIsBreakable.
 */
export function breakableAssets(assets: Asset[], ownerID?: number | null): Asset[] {
	return assets.filter(
		(a) =>
			!a.is_destroyed &&
			(ownerID == null || a.owner_id === ownerID) &&
			(isBlankAsset(a) || (a.marginalia ?? []).some((m) => !m.is_torn)),
	);
}

/**
 * How many break picks an asset can absorb: one per untorn marginalia, or 1 if
 * it is blank (that single break destroys it). Mirrors the backend's
 * srBreaksAvailable — the pick cap and the server's forfeit gate must agree, or
 * a plan can commit a pick it can never spend.
 */
export function breaksAvailable(asset: Asset): number {
	if (isBlankAsset(asset)) return 1;
	return (asset.marginalia ?? []).filter((m) => !m.is_torn).length;
}

/** Whether a picked tear is still on offer: the note still untorn on one of these assets, or (0, a blank
 *  asset) the asset still blank. A tear whose answer was lost leaves the pick pointing at something gone. */
export function tearOffered(items: Asset[], assetID: number | null, marginaliaID: number | null): boolean {
	if (marginaliaID == null) return false;
	return items.some(
		(a) =>
			a.id === assetID &&
			(marginaliaID === 0 ? isBlankAsset(a) : (a.marginalia ?? []).some((m) => m.id === marginaliaID && !m.is_torn)),
	);
}

/**
 * How many of their own resources a Seek Answers preparer must flaw on a mar: the
 * shortfall (difficulty minus result, never negative), capped by how many of their
 * resources can still be flawed.
 *
 * Backend mirror: game.SeekAnswersMarPenalty.
 */
export function seekAnswersMarPenalty(difficulty: number, result: number, eligible: number): number {
	return Math.min(Math.max(difficulty - result, 0), eligible);
}

/**
 * Whether an asset still stands after one marginalia is torn: it needs a second
 * intact one. A riposte's break must leave the requested peer standing so it can
 * be surrendered, so the server refuses its last intact marginalia (and a blank
 * peer has none to name).
 *
 * Backend mirror: ecRiposteBreakHandler's CountIntactMarginalia check.
 */
export function survivesABreak(asset: Asset | null | undefined): boolean {
	return (asset?.marginalia ?? []).filter((m) => !m.is_torn).length >= 2;
}

/**
 * Players other than the given one. Standard prep-target list shape;
 * returns the full list if `exclude` is null (e.g. spectator view).
 */
export function playersExcept(players: Player[], exclude: number | null): Player[] {
	return players.filter((p) => p.id !== exclude);
}

/**
 * Intact, un-leveraged assets owned by `ownerID`. Used by Clandestinely
 * Liaise's keep-secret picker, Make War's leverage_two list, etc.
 * `null` ownerID returns [].
 */
export function ownerUnleveragedAssets(assets: Asset[], ownerID: number | null): Asset[] {
	if (ownerID == null) return [];
	return assets.filter((a) => a.owner_id === ownerID && !a.is_destroyed && !a.is_leveraged);
}

/**
 * Intact assets owned by `ownerID`. `null` ownerID returns [].
 */
export function ownerIntactAssets(assets: Asset[], ownerID: number | null): Asset[] {
	if (ownerID == null) return [];
	return assets.filter((a) => a.owner_id === ownerID && !a.is_destroyed);
}

/**
 * Whether a player has a peer who could be brought to a liaison: one they own that
 * is not destroyed. A partner with none cannot be liaised with, so the re-aim form
 * shows them as unavailable. Mirrors the server's clValidateMeetingPeer.
 */
export function liaisePeersOf(assets: Asset[], playerID: number): Asset[] {
	return assets.filter((a) => a.owner_id === playerID && a.asset_type === 'peer' && !a.is_destroyed);
}
