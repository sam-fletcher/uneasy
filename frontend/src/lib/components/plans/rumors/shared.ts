// shared.ts
// The facts about one Spread Rumors plan that more than one step reads: whose turn it
// is to act, which asset the rumor is about, which asset the break and leverage land
// on, what the options are called. Worked out once, from the plan context and the
// plan, and handed to each step as `scene`, rather than each step repeating the same
// dozen lookups.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Asset, Plan } from '#lib/api/index.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import type { SpreadRumorsResolutionData } from '#lib/plans/resolutionData/spread_rumors.js';
import { assetSlot, playerSlot, possessiveSlot } from '#lib/slotText.js';
import { breakableAssets, breaksAvailable, resolutionActorID } from '../shared';
import type { PlanContext } from '../types';

export interface RumorOption {
	/** Slot text (lib/slotText.ts): the names in `label` and `summary` are `{p12}` / `{a7}` slots,
	 *  drawn by <SlotText> in their colours; `plainSlots` gives the plain words for an aria-label. */
	key: string;
	label: string;
	/** Viewer-neutral wording where `label` speaks to the picker ("Hide yourself…"). */
	summary?: string;
}

/**
 * The book's make list. (d) and (e) are its words verbatim: (e) is GLOATING —
 * "Relish in its glory" is the point — not a change of attribution, which is why
 * it carries the whole sentence. The labels read for the branch in play: on a
 * mar every option is aimed at the preparer's main character and the preparer's
 * assets, not at the rumor's original subject.
 *
 * The names are slots, not strings, so the panels can draw them in their colours: `mc` is the
 * asset slot of the main character (or plain words when there is none), `preparer`,
 * `targetOwner` and `shelter` (whose assets hide the source) are player slots. The hide and
 * reveal labels are facts about the shelter, so the picker reads that name as "you" (design
 * principle 10); their `summary` is the record's, third person.
 */
export function rumorOptions(
	mar: boolean,
	names: { mc: string; preparer: string; targetOwner: string; shelter: string },
): RumorOption[] {
	const mc = names.mc;
	return [
		{
			key: 'break_target',
			label: mar ? `Break ${mc} — tear one of its marginalia` : 'Break the target asset — tear a marginalia',
		},
		{ key: 'leverage_target', label: mar ? `Leverage ${mc}` : 'Leverage the target asset' },
		{
			key: 'take_asset',
			label: mar
				? `Take an asset from ${names.preparer} — they must consent`
				: `Take an asset from ${names.targetOwner} — they must consent`,
		},
		{
			key: 'hide_source',
			label: `Hide the source of the rumor. Add it as a secret to one of ${possessiveSlot(names.shelter)} assets.`,
			summary: 'The source of the rumor is hidden — it becomes a secret on one of their assets.',
		},
		{
			key: 'reveal_source',
			label: 'Reveal the source of the rumor. Relish in its glory.',
			summary: 'The source of the rumor is revealed, and relishes in its glory.',
		},
	];
}

/** The read-only "What can happen?" reference. Viewer-neutral wording, since everyone at the table
 *  reads it. */
function rumorBuffet(optionsFor: (mar: boolean) => RumorOption[]): BuffetTab[] {
	return [
		{
			key: 'make',
			label: 'Make',
			intro: 'Pick options equal to the dice result (repeatable):',
			opts: optionsFor(false).map((o) => ({ key: o.key, label: o.summary ?? o.label })),
		},
		{
			key: 'mar',
			label: 'Mar',
			intro: 'Pick options equal to (difficulty − result), aimed at the preparer’s main character (repeatable):',
			opts: optionsFor(true).map((o) => ({ key: o.key, label: o.summary ?? o.label })),
		},
	];
}

/** The same before the roll, for the roll's sheet: no counter-target is pinned yet, so the mar's
 *  options name the preparer's main character. */
export function rumorBuffetBeforeRoll(plan: Plan, assets: Asset[]): BuffetTab[] {
	const main = assets.find((a) => a.owner_id === plan.preparer_id && a.is_main_character && !a.is_destroyed);
	const owner = assets.find((a) => a.id === plan.target_asset_id)?.owner_id;
	return rumorBuffet((mar) =>
		rumorOptions(mar, {
			mc: main ? assetSlot(main.id) : 'their main character',
			preparer: playerSlot(plan.preparer_id),
			targetOwner: owner != null ? playerSlot(owner) : 'the asset’s owner',
			shelter: playerSlot(plan.preparer_id),
		}),
	);
}

export function rumorScene(ctx: PlanContext, plan: Plan, srData: SpreadRumorsResolutionData) {
	const { assets, currentPlayerID, plans, rollOutcome } = ctx;
	const mar = rollOutcome === 'mar';

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = currentPlayerID === plan.preparer_id;
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	const amChoiceActor = currentPlayerID != null && currentPlayerID === resolutionActorID(plan, plans);

	// ── What the rumor is about ──────────────────────────────────────────────
	const targetAsset = plan.target_asset_id != null ? (assets.find((a) => a.id === plan.target_asset_id) ?? null) : null;
	const targetAssetOwnerID = targetAsset?.owner_id ?? null;

	// On a mar, the rumor that spreads is about the preparer: its subject is their
	// main character (pinned server-side once the options apply), and every option
	// is aimed at it.
	const liveMainCharacter =
		assets.find((a) => a.owner_id === plan.preparer_id && a.is_main_character && !a.is_destroyed) ?? null;
	const mcAsset =
		srData.counter_target_asset_id != null
			? (assets.find((a) => a.id === srData.counter_target_asset_id) ?? null)
			: liveMainCharacter;
	const mcName = mcAsset?.name ?? 'their main character';
	const mcSlot = mcAsset ? assetSlot(mcAsset.id) : mcName;

	// ── Actor routing ────────────────────────────────────────────────────────
	// On make the preparer drives the picker and sub-flows. On mar the
	// target-asset owner does. `isActor` captures whichever applies.
	const isActor =
		currentPlayerID == null
			? false
			: mar
				? currentPlayerID === targetAssetOwnerID
				: // make (or unresolved): preparer drives — or the perform_steps winner
					// of a demand against this plan, when one applies.
					amChoiceActor;

	// The player whose deeds these are: the preparer on make, the target-asset
	// owner driving the counter-rumor on mar.
	const actorID = mar && targetAssetOwnerID != null ? targetAssetOwnerID : resolutionActorID(plan, plans);
	// Whose assets shelter the secret: the preparer's on a make (whoever is acting),
	// the counter-rumor's author on a mar.
	const shelterID = mar ? actorID : plan.preparer_id;

	// ── Break target ─────────────────────────────────────────────────────────
	// Candidate assets for the break-target picker.
	//  - make: only the plan's target asset (one card).
	//  - mar:  only the preparer's main character (one card).
	// AssetCardSelectable's marginalia-pick mode renders the per-line
	// checkboxes; asset identity is derived from the chosen marginalia (or,
	// for a blank asset, from the card itself — see breakableAssets).
	const btMarginaliaAssets = mar
		? // Only the counter-rumor's subject: the actor picks WHICH marginalia, not
			// which asset (ruling Q2).
			mcAsset
			? breakableAssets([mcAsset])
			: []
		: targetAsset
			? breakableAssets([targetAsset])
			: [];
	// Each break_target pick spends one break, so the live cap is the total
	// available — picking more would commit a pick with nothing left to tear,
	// which then wedges resolution (CanComplete blocks until every break_target
	// pick is performed or forfeited via sr-forfeit-step). Mirrors the server's
	// srEligibleBreakTargets.
	const btMarginaliaCap = btMarginaliaAssets.reduce((sum, a) => sum + breaksAvailable(a), 0);

	// ── The options, as this viewer's branch calls them ──────────────────────
	const optionsFor = (forMar: boolean) =>
		rumorOptions(forMar, {
			mc: mcSlot,
			preparer: playerSlot(plan.preparer_id),
			targetOwner: targetAssetOwnerID != null ? playerSlot(targetAssetOwnerID) : 'the asset’s owner',
			shelter: playerSlot(shelterID),
		});
	const options = optionsFor(mar);

	const buffet = rumorBuffet(optionsFor);

	return {
		srData,
		mar,
		isPreparer,
		isActor,
		targetAsset,
		targetAssetOwnerID,
		mcAsset,
		mcName,
		actorID,
		shelterID,
		btMarginaliaAssets,
		btMarginaliaCap,
		options,
		buffet,
	};
}

export type RumorScene = ReturnType<typeof rumorScene>;

/**
 * The text a hide-the-source box starts from, and what it says if left as it is: "You were
 * the source of the rumor: “…”", or "<name> was the source of the rumor: “…”" when a Make
 * Demands winner hides the preparer's source for them. Mirrors the default secret text in
 * handler/plan_spread_rumors_routes.go (the hide-source route), which writes this sentence
 * when the request's secret_text is blank. Keep the two in step.
 */
export function hideSourcePrefill(rumorText: string, standInName: string | null): string {
	const quoted = `“${rumorText}”`;
	return standInName == null
		? `You were the source of the rumor: ${quoted}`
		: `${standInName} was the source of the rumor: ${quoted}`;
}

/**
 * What the server is sent for a hide-the-source box. An unedited box sends '' so the server
 * writes its own sentence: the pre-fill can run past the secret cap (1000) when the rumor is
 * long, and the server's default is never refused. Anything edited is sent trimmed.
 */
export function hideSourceSendText(text: string, prefill: string): string {
	const trimmed = text.trim();
	return trimmed === prefill ? '' : trimmed;
}

/** How many of the picked choices are `key`. */
export function countIn(choices: string[], key: string): number {
	return choices.filter((c) => c === key).length;
}

/** Said under the button whose press leaves nothing owed. */
export const LAST_STEP_TEXT = 'This is the last step: Spread Rumors resolves when you submit.';

/** The picked options as the flat list the server takes: each key once per pick, in option order. */
export function flatChoices(options: readonly RumorOption[], counts: Record<string, number>): string[] {
	const flat: string[] = [];
	for (const opt of options) {
		for (let i = 0; i < (counts[opt.key] ?? 0); i++) flat.push(opt.key);
	}
	return flat;
}

/** Whether to ask for the preparer's kept-secret draft to start the rumor field from. Only their own
 *  screen: in a watcher's copy the panel is drawn AS the preparer, and the draft is theirs to read, never
 *  the viewer's (round 16; a copy of a text step shows the box empty, resolution has no live drafts). */
export const shouldFetchSecretDraft = (copy: boolean, isPreparer: boolean, isSecret: boolean): boolean =>
	!copy && isPreparer && isSecret;

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function rumorBody(at: {
	preRollDone: boolean;
	choicesDone: boolean;
	mar: boolean;
	isActor: boolean;
	countered: boolean;
	consentAsked: boolean;
	rollOutcome: 'make' | 'mar' | null;
	choosingAssets: boolean;
}) {
	if (!at.preRollDone) return 'cast';
	if (at.mar && !at.choicesDone && !at.countered && !at.consentAsked) return 'counter';
	if (at.consentAsked) return 'consent';
	if (at.rollOutcome != null && !at.choicesDone) return at.isActor && at.choosingAssets ? 'take' : 'pick';
	return at.choicesDone ? 'after' : '';
}
