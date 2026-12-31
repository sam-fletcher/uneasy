// shared.ts
// What the Chronicle Histories steps have in common: the option list, the "what can
// happen?" reference, and the facts about one plan that more than one step reads — the
// artifacts (invoked or not), how many make choices remain, which mar choices are in.
// Worked out once from the plan context and the plan and handed to each step as `scene`.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Plan, Asset } from '#lib/api/index.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import { parseResolutionData, assetsWithIntactMarginalia, resolutionActorID } from '../shared';
import type { PlanContext } from '../types';

export const OPTIONS = [
	{ key: 'break_artifact', label: 'Break an invoked artifact', desc: ' — Choose a marginalia to tear.' },
	{ key: 'invoke_another', label: 'Invoke another artifact', desc: '  and introduce it to the scene.' },
	{ key: 'echo_present', label: "Cut to the present to show history's impact", desc: '' },
	{
		key: 'total_control',
		label: 'Take narrative control of a moment',
		desc: " — The player whose character it is decides how they act; if you can't agree, drop this option.",
	},
] as const;

// Read-only "what can happen?" reference (shared Buffet).
export const BUFFET_TABS: BuffetTab[] = [
	{
		key: 'make',
		label: 'Make',
		// The dice result, as Seek's and Spread Rumors' buffets say: the reader may be the stand-in who picks.
		intro: 'Choose X options equal to the dice result:',
		opts: OPTIONS.map((o) => ({ key: o.key, label: o.label, desc: o.desc })),
	},
	{
		key: 'mar',
		label: 'Mar',
		always: 'Every player, the preparer included, chooses one of these instead:',
		opts: OPTIONS.map((o) => ({ key: o.key, label: o.label })),
	},
];

export const BREAK_HINT = 'Needs an invoked artifact that still has a marginalia to tear.';

export const optionLabel = (key: string): string => OPTIONS.find((o) => o.key === key)?.label ?? key;

// The verb for a step that names an artifact; null for the narrative options,
// which fall back to their option label.
export const stepVerb = (option: string): string | null => {
	switch (option) {
		case 'break_artifact':
			return 'Broke';
		case 'invoke_another':
			return 'Invoked';
		default:
			return null;
	}
};

export function chronicleScene(ctx: PlanContext, plan: Plan) {
	const { assets, currentPlayerID, plans, activeRoll } = ctx;

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = currentPlayerID === plan.preparer_id;
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	const actorID = resolutionActorID(plan, plans);
	const amChoiceActor = currentPlayerID != null && currentPlayerID === actorID;

	const ch = parseResolutionData(plan).chronicle_histories ?? {};

	// ── Invoked-artifact tracking ────────────────────────────────────────────
	const invokedIDs = ch.invoked_artifact_ids ?? [];
	// Pre-roll artifact-invocation is gated by resolution_data.invoke_phase_closed,
	// which the server flips true inside the cast-roll route.
	const invokePhaseClosed = ch.invoke_phase_closed ?? false;
	const invokedArtifacts = invokedIDs.map((id) => assets.find((a) => a.id === id)).filter((a): a is Asset => a != null);
	const allArtifacts = assets.filter((a) => a.asset_type === 'artifact' && !a.is_destroyed);
	const uninvokedArtifacts = allArtifacts.filter((a) => !invokedIDs.includes(a.id));

	// "Break an invoked artifact" needs an invoked artifact with a marginalia left.
	const breakableInvoked = assetsWithIntactMarginalia(invokedArtifacts);
	const canBreak = breakableInvoked.length > 0;

	// ── Make: server-authoritative progress ──────────────────────────────────
	// Budget = the dice result (captured server-side on the first step; fall back
	// to the live roll result before then).
	const makeChoicesDone = ch.make_choices_done ?? 0;
	const makeBudget = (ch.make_budget ?? 0) || (activeRoll?.result ?? 0);
	const makeRemaining = Math.max(0, makeBudget - makeChoicesDone);
	const makeStarted = makeChoicesDone > 0;
	// Make-path choices are the entries with player_id null.
	const makeChoices = (parseResolutionData(plan).make_mar_choices ?? [])
		.filter((c) => c.player_id == null)
		.map((c) => c.option);

	// ── Mar: decoded choice entries (player_id set). Make entries leave player_id null.
	const marEntries = (parseResolutionData(plan).make_mar_choices ?? [])
		.filter((c) => c.player_id != null)
		.map((c) => ({ playerID: c.player_id as number, choice: c.option }));
	const myMarSubmitted = currentPlayerID != null && marEntries.some((e) => e.playerID === currentPlayerID);
	const marRequired = ch.mar_required_choices ?? 0;
	const allMarSubmitted = marRequired > 0 && marEntries.length >= marRequired;

	// ── Tier-1 committed state (ADR-006) ─────────────────────────────────────
	// The specifics of every step taken so far — which artifact was broken or
	// invoked, and the chronicler's own words — recorded in resolution_data and
	// shown at full opacity to EVERY viewer, so a committed choice persists in
	// the panel instead of collapsing to an option count when its picker commits.
	// Nothing here is hidden information: invocations, breaks and narration are
	// all public acts.
	const steps = ch.steps ?? [];
	const stepAssetName = (id: number | undefined): string =>
		id == null ? 'an artifact' : (assets.find((a) => a.id === id)?.name ?? 'an artifact');

	return {
		isPreparer,
		actorID,
		amChoiceActor,
		invokePhaseClosed,
		invokedArtifacts,
		allArtifacts,
		uninvokedArtifacts,
		breakableInvoked,
		canBreak,
		makeBudget,
		makeRemaining,
		makeStarted,
		makeChoices,
		marEntries,
		myMarSubmitted,
		marRequired,
		allMarSubmitted,
		steps,
		stepAssetName,
	};
}

export type ChronicleScene = ReturnType<typeof chronicleScene>;

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function chronicleBody(scene: Pick<ChronicleScene, 'invokePhaseClosed'>, rollOutcome: 'make' | 'mar' | null) {
	if (!scene.invokePhaseClosed) return 'cast';
	return rollOutcome ?? '';
}
