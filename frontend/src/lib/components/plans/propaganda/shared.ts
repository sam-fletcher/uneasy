// shared.ts
// What the Spread Propaganda steps have in common: the option list and the "what can
// happen?" reference, and the facts about one plan that more than one step reads — whether
// the pre-roll is done and the choices committed, which sub-steps still owe something,
// whose retinue and assets they spend. Worked out once from the plan context and the plan
// and handed to each step as `scene`.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Asset, Plan } from '#lib/api/index.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import {
	MAKE_OPTIONS,
	MAR_OPTIONS,
	choicesCommitted,
	parseResolutionData,
	breakableAssets,
	breaksAvailable,
	resolutionActorID,
} from '../shared';
import type { PlanContext } from '../types';

// make and mar option keys don't overlap, so a completed choice list can
// be labelled without knowing which outcome produced it.
// Read-only "what can happen?" reference (shared Buffet).
export const BUFFET_TABS: BuffetTab[] = [
	{
		key: 'make',
		label: 'Make',
		opts: (MAKE_OPTIONS.spread_propaganda ?? []).map((o) => ({ key: o.key, label: o.label })),
	},
	{
		key: 'mar',
		label: 'Mar',
		intro: 'Pick options equal to (difficulty − result), repeatable:',
		opts: (MAR_OPTIONS.spread_propaganda ?? []).map((o) => ({ key: o.key, label: o.summary ?? o.label })),
	},
];

export const SP_ALL_OPTIONS = [...(MAKE_OPTIONS.spread_propaganda ?? []), ...(MAR_OPTIONS.spread_propaganda ?? [])];

/** Said under the button whose press leaves nothing owed. */
export const LAST_STEP_TEXT = 'This is the last step: Spread Propaganda resolves when you submit.';

/** The preparer's retinue and breakables: what give_peer and break_self spend picks on. Mirrors
 *  spEligibleGivePeers / spEligibleSelfBreaks on the server. A blank asset counts as one break (it is
 *  destroyed outright); see breakableAssets / adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md D3. */
export function spHoldings(assets: Asset[], preparerID: number) {
	const preparerPeers = assets.filter((a) => a.owner_id === preparerID && a.asset_type === 'peer' && !a.is_destroyed);
	const preparerBreakable = breakableAssets(assets, preparerID);
	const breakSelfCap = preparerBreakable.reduce((n, a) => n + breaksAvailable(a), 0);
	return { preparerPeers, preparerBreakable, breakSelfCap };
}

/** How many times each mar option has a live target. "Choose options equal to (difficulty − result)",
 *  but if fewer picks have a valid target than that, every one they can: the picker asks for the
 *  smaller number (PickOptions), and the roll's sheet names it (lib/roll/rollNext.ts). */
export function spMarCaps({ peers, breaks, coOpt }: { peers: number; breaks: number; coOpt: boolean }) {
	return { lay_low: 1, counter_prop: coOpt ? 1 : 0, give_peer: peers, break_self: breaks } as Record<string, number>;
}

export function propagandaScene(ctx: PlanContext, plan: Plan) {
	const { assets, currentPlayerID, plans, activeRoll } = ctx;

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = currentPlayerID === plan.preparer_id;
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	// Who performs those steps: the preparer, or — after a Make Demands
	// perform_steps win — the winner, in their place (the server refuses the
	// preparer every one of them). The retinue and assets are still the
	// PREPARER's, so copy that says "your" has to say whose when they aren't.
	const actorID = resolutionActorID(plan, plans);
	const amChoiceActor = currentPlayerID != null && currentPlayerID === actorID;

	const spData = parseResolutionData(plan).spread_propaganda ?? {};

	// ── Pre-roll: summarise the message, say how it is spreading ─────────────
	// OnResolve parks the plan with no roll; the preparer's narration is posted for
	// the table (who read it to decide whether to help or interfere) and only then
	// does the roll open. Plans that rolled before the step existed carry no flag, so
	// "a roll exists for this plan" counts as done too.
	const rollForThisPlan = activeRoll != null && activeRoll.plan_id === plan.id;
	const hasCommittedChoices = choicesCommitted(parseResolutionData(plan));
	const preRollDone = (spData.pre_roll_done ?? false) || rollForThisPlan || hasCommittedChoices;
	// A counter-propaganda plan (mar option d) opens at the pre-roll step, but its
	// preparer — the top interferer — may decline instead of rolling.
	const isCounter = spData.original_plan_id != null;
	// A counter-propaganda answers a parent plan that may still owe a step (it carries
	// on) or may already have resolved (nothing left to carry on). Unknown says neither.
	const parentID = spData.original_plan_id;
	const parentStatus = parentID == null ? null : (plans.find((p) => p.id === parentID)?.status ?? null);

	const existingChoices = (parseResolutionData(plan).make_mar_choices ?? []).map((c) => c.option);
	const choicesDone = hasCommittedChoices;

	const { preparerPeers, preparerBreakable, breakSelfCap } = spHoldings(assets, plan.preparer_id);

	// ── Mar asset-picker effects (driven by the preparer) ─────────────────────
	// give_peer (a) and break_self (c) are repeatable: the preparer picks a
	// peer/marginalia to hand over or break once per pick. "Owed" comes from
	// how many times the option was picked (server-authoritative, mirrors
	// pickedChoiceCount on the backend) versus how many have been performed.
	const givePeerPicked = existingChoices.filter((c) => c === 'give_peer').length;
	const givePeerDone = spData.give_peer_done ?? 0;
	const needsGivePeer = givePeerDone < givePeerPicked;
	const breakSelfPicked = existingChoices.filter((c) => c === 'break_self').length;
	const breakSelfDone = spData.break_self_done ?? 0;
	const needsBreakSelf = breakSelfDone < breakSelfPicked;
	const marEffectsPending = needsGivePeer || needsBreakSelf;
	// A made plan requires the preparer to author the artifact before completion.
	const artifactPending = !!spData.artifact_required && spData.artifact_id == null;
	// Everything the preparer must still do before the plan can be completed.
	const preparerActionPending = marEffectsPending || artifactPending;
	// Steps still owed, in submits: the artifact, each peer to give, each asset to
	// break. The plan resolves itself when the last one lands (the server
	// auto-completes it), so the submit that takes this to one is the ending one.
	const stepsOwed = (artifactPending ? 1 : 0) + (givePeerPicked - givePeerDone) + (breakSelfPicked - breakSelfDone);
	// A made plan's artifact is authored by the choice actor.
	const needsArtifactCreation = amChoiceActor && artifactPending;

	return {
		isPreparer,
		actorID,
		amChoiceActor,
		spData,
		preRollDone,
		isCounter,
		parentStatus,
		existingChoices,
		choicesDone,
		preparerPeers,
		preparerBreakable,
		breakSelfCap,
		givePeerPicked,
		givePeerDone,
		needsGivePeer,
		breakSelfPicked,
		breakSelfDone,
		needsBreakSelf,
		marEffectsPending,
		artifactPending,
		preparerActionPending,
		stepsOwed,
		needsArtifactCreation,
	};
}

export type PropagandaScene = ReturnType<typeof propagandaScene>;

/** The step the panel's error line is filed under (#lib/plans/stepLine): the cast, the pick, or what the
 *  picks still owe. */
export function propagandaStep(
	s: Pick<PropagandaScene, 'preRollDone' | 'choicesDone' | 'artifactPending' | 'givePeerDone' | 'breakSelfDone'>,
): string {
	if (!s.preRollDone) return 'cast';
	if (!s.choicesDone) return 'pick';
	return `after:${s.artifactPending}:${s.givePeerDone}:${s.breakSelfDone}`;
}

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function propagandaBody(
	scene: Pick<PropagandaScene, 'preRollDone' | 'choicesDone'>,
	rollOutcome: 'make' | 'mar' | null,
) {
	if (!scene.preRollDone) return 'cast';
	if (rollOutcome === 'mar' && !scene.choicesDone) return 'pick';
	return scene.choicesDone ? 'after' : '';
}
