// shared.ts
// What the Make Introductions steps have in common: the mar's four fates, the "what can
// happen?" reference, and the facts about one plan that more than one step reads — the
// peers (drafts), who acts, which arrivals and fates are still owed. Worked out once from
// the plan context and the plan and handed to each step as `scene`.
//
// The peers named pre-roll are DRAFTS, not assets: nobody joins a retinue until they
// arrive, and arriving is what creates them. So the steps address peers by draft id,
// and read their names out of resolution_data rather than the asset list.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Plan } from '#lib/api/index.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import { choicesCommitted, parseResolutionData, resolutionActorID } from '../shared';
import { parseMakeIntroductionsData, miPendingArrivals } from '#lib/plans/resolutionData/make_introductions.js';
import type { PlanContext } from '../types';

export const MI_MAR_OPTIONS = [
	{ key: 'other_retinue', label: 'Another retinue' },
	{ key: 'broken_arrival', label: 'Not who you thought' },
	{ key: 'delayed', label: 'Delayed' },
	{ key: 'broken_journey', label: 'Broken journey' },
];

// What each peer's mar can turn into — a read-only preview for every
// player, so whoever might be named recipient or author can see it coming.
export const MI_BUFFET_TABS: BuffetTab[] = [
	{
		key: 'make',
		label: 'Make',
		always: 'Every named peer arrives, and the newcomer is described with a marginalia.',
	},
	{
		key: 'mar',
		label: 'Mar',
		intro: 'Each peer gets a different one of these:',
		opts: [
			{
				key: 'other_retinue',
				label: 'Another retinue',
				desc: 'The peer joins another player’s retinue; that player writes their marginalia.',
			},
			{
				key: 'broken_arrival',
				label: 'Not who you thought',
				desc: 'They arrive, but another player writes who they really are.',
			},
			{
				key: 'delayed',
				label: 'Delayed',
				desc: 'A d6 sets how many rows they spend on the road; past row 13 they never arrive.',
			},
			{ key: 'broken_journey', label: 'Broken journey', desc: 'They arrive torn, marked by the journey.' },
		],
	},
];

export function introductionsScene(ctx: PlanContext, plan: Plan) {
	const { currentPlayerID, plans, rollActive, rollOutcome } = ctx;

	// Every resolution step (naming, arrivals, mar fates) belongs to the
	// preparer — or, when a Make Demands perform_steps win transfers it, to the
	// winner alone; the server locks the preparer out then.
	//
	// Naming the peers and rolling are the exception: a perform_steps win is
	// post-roll only, so those stay with the preparer (the server 403s the winner).
	const actorID = resolutionActorID(plan, plans);
	const isPreparer = currentPlayerID === plan.preparer_id;
	const isActor = actorID != null && currentPlayerID === actorID;

	// The server commits the roll's outcome the moment the dice land (ForcedChoice), so
	// "committed" is the marker, not the picks: the mar commits with none.
	const choicesDone = choicesCommitted(parseResolutionData(plan));

	// Pre-roll peer-naming state.
	//
	// MI defers its dice roll until the preparer has named each of peer_count peers.
	const miData = parseMakeIntroductionsData(plan);
	const miPeerCountTarget = miData.peer_count ?? 0;
	const drafts = miData.drafts ?? [];
	// True only while we're in the pre-roll naming window: plan resolving and no dice roll
	// yet. The names and the roll are one move, so the names on the plan say nothing; a
	// plan past its roll has `choicesDone`, whether or not the roll is on the page.
	const needsPeerNaming = !rollActive && rollOutcome == null && !choicesDone && miPeerCountTarget > 0;

	// ── Arrival: the crossing from draft to asset ─────────────────────────────
	// One peer at a time, in naming order.
	const pendingArrivals = miPendingArrivals(miData);
	const arrivingDraft = pendingArrivals[0] ?? null;
	const arrivalsOwed = pendingArrivals.length;

	// ── Per-peer mar resolution ───────────────────────────────────────────────
	const marPending = !!miData.mar_pending;
	const marOutcomes = miData.mar_outcomes ?? [];
	const outcomeFor = (draftID: string) => marOutcomes.find((o) => o.draft_id === draftID) ?? null;
	const unresolvedDrafts = drafts.filter((d) => !outcomeFor(d.id));
	// Peers whose marginalia this player owes — both the broken_arrival author
	// and the other_retinue recipient, since D6 hands the note to the new owner.
	const myAuthorDrafts = drafts.filter((d) => {
		const o = outcomeFor(d.id);
		return o != null && !o.done && o.author_player_id === currentPlayerID;
	});
	// Each peer gets a different outcome (rulebook p.52), so the ones already
	// handed out are greyed. Each maps to the peer it went to, so the chip can say who.
	const usedOutcomes = new Map<string, string>(
		marOutcomes.map((o) => [o.outcome, drafts.find((d) => d.id === o.draft_id)?.name ?? '']),
	);
	// Outcomes still waiting on someone's marginalia. The plan resolves the moment
	// every peer has an outcome and none of these remain, so the submit that takes
	// both to zero is the ending one (and the line under it says so).
	const outcomesAwaitingWriting = marOutcomes.filter((o) => !o.done).length;

	// Which peer the viewer's open step is about, for the error line (#lib/plans/stepError). An
	// author can owe several, each with its own form, so there it is all of them.
	const openStep = !marPending
		? (arrivingDraft?.id ?? '')
		: (unresolvedDrafts[0]?.id ?? myAuthorDrafts.map((d) => d.id).join(' '));

	return {
		isPreparer,
		isActor,
		choicesDone,
		miPeerCountTarget,
		drafts,
		needsPeerNaming,
		arrivingDraft,
		arrivalsOwed,
		marPending,
		outcomeFor,
		unresolvedDrafts,
		myAuthorDrafts,
		usedOutcomes,
		outcomesAwaitingWriting,
		openStep,
	};
}

export type IntroductionsScene = ReturnType<typeof introductionsScene>;

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function introductionsBody(
	scene: Pick<
		IntroductionsScene,
		'needsPeerNaming' | 'isPreparer' | 'isActor' | 'choicesDone' | 'arrivingDraft' | 'marPending' | 'unresolvedDrafts'
	>,
	rollOutcome: 'make' | 'mar' | null,
) {
	if (scene.needsPeerNaming && scene.isPreparer) return 'name';
	// Each newcomer has a form of their own, which takes the last one's place; the marginalia a
	// player owes are all drawn at once, so writing one of them is a line ticked off.
	if (rollOutcome === 'make' && scene.choicesDone && scene.arrivingDraft && scene.isActor)
		return `arrival:${scene.arrivingDraft.id}`;
	if (rollOutcome === 'mar' && scene.marPending) return `fates:${scene.unresolvedDrafts[0]?.id ?? 'written'}`;
	return '';
}
