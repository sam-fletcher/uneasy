// shared.ts
// What the Propose Decree steps have in common: the facts about one plan that more than
// one step reads — who sits on the council, who still owes a decision, whose turn it is to
// amend, whether the debate is open and the law written. Worked out once from the plan
// context and the plan and handed to each step as `scene`, rather than each step
// repeating the same lookups.
//
// Plain data, no runes: the panel calls it inside a template `{const}` tag, so it is
// recomputed whenever the context or the plan changes, as the `$derived`s it replaces
// were.

import type { Plan } from '#lib/api/index.js';
import { parseResolutionData, ownerUnleveragedAssets, resolutionActorID, planActors } from '../shared';
import type { PlanContext } from '../types';

export function decreeScene(ctx: PlanContext, plan: Plan) {
	const { assets, players, rankings, currentPlayerID, plans, rollActive, rollOutcome } = ctx;

	// The preparer resolves their own plan; the perform_steps demand winner may
	// drive the choice in their place.
	const isPreparer = currentPlayerID === plan.preparer_id;
	// Post-roll steps belong to the perform_steps winner when one holds the plan,
	// else the preparer (mirrors the server's actsForPreparer). Pre-roll steps
	// stay on isPreparer: perform_steps is post-roll only.
	const amChoiceActor = currentPlayerID != null && currentPlayerID === resolutionActorID(plan, plans);

	// Who the resource the law creates goes to: the preparer, or a keep_assets winner
	// in their place (the server's pdCreateLawAsset). The enacting stand-in is not it.
	const recipientID = planActors(plan, plans).recipientID;

	// ── Resolve: decoded state ───────────────────────────────────────────────
	const rd = parseResolutionData(plan).propose_decree ?? {};
	const signatoryID = rd.signatory_id ?? null;
	const council = rd.signatory_player_ids ?? [];
	const declined = rd.declined_player_ids ?? [];
	// The asset each joiner leveraged to join, by player id. Only joiners have one: auto-seated members
	// (the preparer, those above them, the monarch's owner) never leveraged, and a game parked mid-council
	// before the server recorded this has joiners with none. Both read as "no entry".
	const councilAssetByPlayer = new Map<number, number>(
		(rd.council_leverage ?? []).map((l) => [l.player_id, l.asset_id]),
	);
	const debateStarted = rd.debate_started ?? false;
	const outcome = rd.outcome ?? '';
	const addendum = rd.addendum ?? '';
	const addendumConnector = rd.addendum_connector ?? '';
	const addendumPlaced = rd.addendum_placed ?? false;
	const amendmentOrder = rd.amendment_order ?? [];
	const amendedBy = rd.amended_by ?? [];
	const lawID = rd.law_id ?? null;
	const lawText = rd.law_text ?? '';

	// Next council member who must amend the marred law (null = none left).
	const nextAmender = amendmentOrder.find((id) => !amendedBy.includes(id)) ?? null;
	const amendmentsRemaining = amendmentOrder.filter((id) => !amendedBy.includes(id)).length;
	const myAmendTurn = currentPlayerID != null && nextAmender === currentPlayerID;

	function powerRank(playerID: number | null): number | null {
		if (playerID == null) return null;
		const r = rankings.find((x) => x.category === 'power' && x.player_id === playerID);
		return r?.rank ?? null;
	}

	const preparerRank = powerRank(plan.preparer_id);
	const myRank = powerRank(currentPlayerID);
	const amMember = currentPlayerID != null && council.includes(currentPlayerID);
	const amSignatory = currentPlayerID != null && signatoryID === currentPlayerID;
	// The addendum is a post-roll step: when the signatory is the preparer, a
	// perform_steps winner places it instead (the server's pdSetAddendumHandler
	// uses actsForPreparer then); a third-party signatory is unchanged.
	const addendumActorID = signatoryID === plan.preparer_id ? resolutionActorID(plan, plans) : signatoryID;
	const amAddendumActor = currentPlayerID != null && addendumActorID === currentPlayerID;
	const amDeclined = currentPlayerID != null && declined.includes(currentPlayerID);
	// Eligible to decide (join or decline): the "other players" — those ranked
	// BELOW the preparer on power (higher rank number). The Monarch and everyone
	// above the preparer are already auto-seated for free, so they never decide.
	const eligibleToDecide = currentPlayerID != null && myRank != null && preparerRank != null && myRank > preparerRank;
	// Still owes a decision: eligible, and has neither joined nor declined.
	const canDecide = eligibleToDecide && !amMember && !amDeclined;

	// Eligible players (ranked below the preparer) who have not yet joined or
	// declined — the council can't be closed until this is empty. Auto-seated
	// members (Monarch, higher-power players) are already in council, so
	// excluding the council list keeps them out without needing the monarch here.
	const pendingDeciderIDs: number[] =
		preparerRank == null
			? []
			: players
					.filter((p) => {
						const r = powerRank(p.id);
						return r != null && r > preparerRank && !council.includes(p.id) && !declined.includes(p.id);
					})
					.map((p) => p.id);

	const myUnleveragedAssets = ownerUnleveragedAssets(assets, currentPlayerID);

	// Has the signatory called the roll yet? We treat the presence of the
	// roll (rollActive or rollOutcome set) as the council being closed.
	const councilClosed = rollActive || rollOutcome != null;
	// make-choice ("pass the decree") records the outcome and opens the
	// law-writing sub-flow (amendments, then the addendum). The law is only
	// ENACTED — its row created, law_id set — once the addendum is placed.
	const outcomeApplied = outcome !== '';
	const lawEnacted = lawID != null;
	const amendmentsDone = amendmentsRemaining === 0;

	// After the signatory's addendum, the preparer enacts: this writes the law
	// and, on a make, creates the resource asset under the name authored here (one
	// transaction — the asset never exists unnamed). The plan auto-resolves.
	const awaitingEnact = outcomeApplied && addendumPlaced && !lawEnacted;
	const isMakeEnact = rollOutcome === 'make';

	return {
		isPreparer,
		amChoiceActor,
		recipientID,
		signatoryID,
		council,
		councilAssetByPlayer,
		declined,
		debateStarted,
		addendum,
		addendumConnector,
		addendumPlaced,
		lawText,
		lawEnacted,
		nextAmender,
		amendmentsRemaining,
		amendmentsDone,
		myAmendTurn,
		amMember,
		amSignatory,
		amAddendumActor,
		amDeclined,
		canDecide,
		pendingDeciderIDs,
		myUnleveragedAssets,
		councilClosed,
		outcomeApplied,
		awaitingEnact,
		isMakeEnact,
	};
}

export type DecreeScene = ReturnType<typeof decreeScene>;

/**
 * A name for the step in front of the viewer, which the panel keeps a refusal's line with:
 * it changes when the table has moved on from what the request was sent at (a new step,
 * another amender, or the viewer's own council decision made).
 */
export function decreeStep(planID: number, scene: DecreeScene, viewerID: number | null): string {
	const at = (step: string) => `${planID}:${step}`;
	if (!scene.councilClosed) {
		if (!scene.debateStarted) return at('debate');
		const decided = viewerID != null && (scene.council.includes(viewerID) || scene.declined.includes(viewerID));
		return at(`council:${decided}`);
	}
	if (!scene.outcomeApplied) return at('roll');
	if (!scene.amendmentsDone) return at(`amend:${scene.nextAmender}`);
	if (!scene.addendumPlaced) return at('addendum');
	return at(scene.lawEnacted ? 'done' : 'enact');
}

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function decreeBody(
	scene: Pick<
		DecreeScene,
		'councilClosed' | 'debateStarted' | 'outcomeApplied' | 'amendmentsDone' | 'addendumPlaced' | 'awaitingEnact'
	>,
	rollOutcome: 'make' | 'mar' | null,
) {
	if (!scene.councilClosed) return scene.debateStarted ? 'debate' : 'open';
	if (!scene.outcomeApplied) return '';
	if (rollOutcome === 'mar' && !scene.amendmentsDone) return 'amend';
	if (scene.amendmentsDone && !scene.addendumPlaced) return 'addendum';
	return scene.awaitingEnact ? 'enact' : 'law';
}
