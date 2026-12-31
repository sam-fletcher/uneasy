// shared.ts
// What the Exchange Courtiers steps have in common: the "what can happen?" reference, the
// per-rules option levels, and the facts about one plan that more than one step reads —
// who is the target, who chooses, who the targeted peer goes to, what the dice margin
// allows, which sub-steps are owed. Worked out once from the plan context and the plan and
// handed to each step as `scene`.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Plan } from '#lib/api/index.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import {
	MAKE_OPTIONS,
	MAR_OPTIONS,
	choicesCommitted,
	parseResolutionData,
	assetName,
	assetsWithIntactMarginalia,
	resolutionActorID,
	survivesABreak,
	planActors,
} from '../shared';
import type { PlanContext } from '../types';

// Read-only "what can happen?" reference (shared Buffet), shown while the plan
// resolves, up to the roll, so players can weigh the trade / make / mar consequences before
// they commit. Every player reads it, the stand-in and the keep-assets winner among them,
// so it never says "you" for the preparer. Before a plan is prepared there is only its short
// summary (lib/plans/planSummaries.ts). The level numbers and margin caps mirror the handler's
// ecMakeLevels/ecMarLevels and ValidateChoices.
export const EC_BUFFET_TABS: BuffetTab[] = [
	{
		key: 'trade',
		label: 'Trade',
		always:
			"Before any roll, the target may name one of the preparer's peers to receive in exchange for the targeted peer. If the preparer accepts, the two peers swap with no roll. Otherwise, they roll.",
	},
	{
		key: 'make',
		label: 'Make',
		always: "The targeted peer goes to the preparer, or to whoever keeps the plan's assets.",
		intro: 'Then choose one, based on how much the preparer beat the difficulty by:',
		opts: [
			{ key: 'messy', label: '+0: Messy', desc: " — The target will break one of the preparer's assets." },
			{ key: 'legal', label: '+1: Legal', desc: ' — Everything went according to plan.' },
			{ key: 'conspiracy', label: '+2: Conspiracy', desc: ' — The peer was in on it from the start.' },
		],
	},
	{
		key: 'mar',
		label: 'Mar',
		intro: 'The target chooses one, based on how much the preparer missed the difficulty by:',
		opts: [
			{ key: 'fair_trade', label: '-1: A Fair Trade', desc: ' — The offered trade goes through.' },
			{
				key: 'riposte',
				label: '-2: Riposte',
				desc: ' — They take the requested asset (the preparer may break it first).',
			},
			{ key: 'forfeit', label: '-3: Forfeit', desc: ' — They take the requested asset.' },
		],
	},
];

// Per-rules option levels (mirror ecMakeLevels/ecMarLevels in the handler).
// The chosen option's level may not exceed the dice margin; the backend
// enforces this too, but disabling here keeps the UI honest.
const EC_MAKE_LEVELS: Record<string, number> = { messy: 0, legal: 1, conspiracy: 2 };
const EC_MAR_LEVELS: Record<string, number> = { fair_trade: 1, riposte: 2, forfeit: 3 };

export function courtiersScene(ctx: PlanContext, plan: Plan) {
	const { assets, currentPlayerID, plans, rollOutcome, activeRoll } = ctx;

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = currentPlayerID === plan.preparer_id;
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	const amChoiceActor = currentPlayerID != null && currentPlayerID === resolutionActorID(plan, plans);
	const isTarget = plan.target_player_id != null && currentPlayerID === plan.target_player_id;

	const rd = parseResolutionData(plan);
	const ec = rd.exchange_courtiers ?? {};
	const ftAssetID = ec.fair_trade_asset_id ?? null;
	const ftAccepted = ec.fair_trade_accepted ?? null;
	const choicesDone = choicesCommitted(rd);
	const choiceActor = rollOutcome === 'mar' ? isTarget : amChoiceActor;

	const preparerIntactPeers = assets.filter(
		(a) => a.owner_id === plan.preparer_id && a.asset_type === 'peer' && !a.is_destroyed,
	);
	const preparerMarginaliaAssets = assetsWithIntactMarginalia(assets, plan.preparer_id);
	// Who the targeted peer goes to on a make: the preparer, unless a Make Demands winner holds
	// keep-assets (the exchange's incoming side redirects to them).
	const peerGoesTo = planActors(plan, plans).recipientID;

	// In a watcher's copy an option that says what "you" gain names the target instead (design
	// principle 10): `copyDesc`, drawn with the {target} slot.
	const tierOptions = (rollOutcome === 'make' ? MAKE_OPTIONS.exchange_courtiers : MAR_OPTIONS.exchange_courtiers) ?? [];
	const pickerOptions = ctx.copy ? tierOptions.map((o) => ({ ...o, desc: o.copyDesc ?? o.desc })) : tierOptions;

	let choiceMargin: number | null = null;
	if (activeRoll && activeRoll.result != null) {
		const diff = activeRoll.adjusted_difficulty ?? activeRoll.difficulty;
		choiceMargin = rollOutcome === 'make' ? activeRoll.result - diff : diff - activeRoll.result;
	}
	const disabledChoiceKeys: string[] =
		choiceMargin == null
			? []
			: Object.entries(rollOutcome === 'make' ? EC_MAKE_LEVELS : EC_MAR_LEVELS)
					.filter(([, lvl]) => lvl > choiceMargin)
					.map(([key]) => key);
	// Why a locked tier can't be picked: it needs a margin at least its level.
	function choiceLockReason(key: string): string | undefined {
		if (!disabledChoiceKeys.includes(key)) return undefined;
		const lvl = (rollOutcome === 'make' ? EC_MAKE_LEVELS : EC_MAR_LEVELS)[key];
		return `needs ${rollOutcome === 'make' ? '+' : '−'}${lvl}`;
	}

	// ── After the choices: the messy break and the riposte ────────────────────
	const messyRequired = ec.messy_break_required ?? false;
	const messyDone = ec.messy_break_done ?? false;
	const riposteAllowed = ec.riposte_allowed ?? false;
	const riposteResolved = ec.riposte_break_resolved ?? false;
	const ripostePending = riposteAllowed && !riposteResolved;
	const requestedPeerName = assetName(assets, ftAssetID);
	const requestedPeer = assets.find((a) => a.id === ftAssetID);
	// The server refuses a break that would destroy the peer (it has to
	// survive to be surrendered), so the picker is only offered while a
	// second intact marginalia remains.
	const canBreakFirst = survivesABreak(requestedPeer);
	const requestedPeerMarginalia = preparerMarginaliaAssets.filter((a) => a.id === ftAssetID);
	const requestedPeerNotes = (requestedPeer?.marginalia ?? []).filter((m) => !m.is_torn).length;

	return {
		isPreparer,
		amChoiceActor,
		isTarget,
		ftAssetID,
		ftAccepted,
		choicesDone,
		choiceActor,
		preparerIntactPeers,
		preparerMarginaliaAssets,
		peerGoesTo,
		pickerOptions,
		choiceMargin,
		disabledChoiceKeys,
		choiceLockReason,
		messyRequired,
		messyDone,
		ripostePending,
		requestedPeerName,
		requestedPeerID: requestedPeer?.id ?? null,
		canBreakFirst,
		requestedPeerMarginalia,
		requestedPeerNotes,
	};
}

export type CourtiersScene = ReturnType<typeof courtiersScene>;

/** The step the panel's error line is filed under (#lib/plans/stepLine). The fair trade is two moves by two
 *  players, the target's offer and the preparer's answer to it: whether an offer stands, not which one, since
 *  "the offer has changed" speaks to the answer still owed. After the roll, the pick, then what it left owed. */
export function courtiersStep(
	scene: Pick<
		CourtiersScene,
		'ftAccepted' | 'ftAssetID' | 'choicesDone' | 'messyRequired' | 'messyDone' | 'ripostePending'
	>,
	rollActive: boolean,
): string {
	if (scene.ftAccepted == null && !rollActive) return scene.ftAssetID == null ? 'offer' : 'answer';
	if (!scene.choicesDone) return 'pick';
	if (scene.messyRequired && !scene.messyDone) return 'messy';
	return scene.ripostePending ? 'riposte' : 'done';
}

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function courtiersBody(
	scene: Pick<
		CourtiersScene,
		'ftAccepted' | 'ftAssetID' | 'choicesDone' | 'messyRequired' | 'messyDone' | 'ripostePending'
	>,
	rollActive: boolean,
	rollOutcome: 'make' | 'mar' | null,
) {
	if (scene.ftAccepted == null && !rollActive) return scene.ftAssetID == null ? 'offer' : 'answer';
	if (rollActive && !scene.choicesDone) return 'stakes';
	if (rollOutcome != null && !scene.choicesDone) return 'pick';
	if (!scene.choicesDone && !(rollOutcome == null && scene.ftAccepted === true)) return '';
	if (scene.messyRequired && !scene.messyDone) return 'messy';
	return scene.ripostePending ? 'riposte' : 'resolving';
}
