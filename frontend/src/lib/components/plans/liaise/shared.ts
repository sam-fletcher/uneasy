// Shared state + derivations for the Clandestinely Liaise step components.
//
// A liaison has two SEATS — the preparer's and the partner's — and each submission step
// fills one. The record keys on the seat's player (kept_secrets, share_submitter_ids,
// the reveal entries), not on whoever is typing, because a Make Demands perform_steps
// winner stands in for the preparer: they fill the preparer's seat and the preparer is
// locked out of it. A demander can also be the partner, and then holds both. Mirrors the
// server's clSeatsFor.
//
// `liaiseSeats` works out, from the plan and who is looking, which seats the viewer
// fills and which of them still owes the current step. Plain data, no runes: the panel
// calls it inside a template `{const}` tag, so it is recomputed with the context as the
// `$derived`s it replaces were. A step that needs an EFFECT to follow a seat reads the
// seat through its own `$derived` (a number or a string), never the whole object, so the
// effect re-runs only when the seat itself changes.

import type { KeptSecret, Plan } from '#lib/api/index.js';
import { parseLiaiseData, type LiaisePhase } from '#lib/plans/resolutionData/liaise.js';
import { planActors, playerName } from '../shared';
import type { PlanContext } from '../types';

export type CLState = {
	phase: LiaisePhase | '';
	partnerID: number | null;
	preparerPeerID: number | null;
	partnerPeerID: number | null;
	delayRevealID: number | null;
	redelayRevealID: number | null;
	keptSecrets: KeptSecret[];
	shareSubmitterIDs: number[];
};

export function clStateOf(plan: Plan | null): CLState {
	const ld = parseLiaiseData(plan);
	return {
		phase: ld.phase ?? '',
		partnerID: ld.partner_id ?? null,
		preparerPeerID: ld.preparer_peer_id ?? null,
		partnerPeerID: ld.partner_peer_id ?? null,
		delayRevealID: ld.delay_reveal_id ?? null,
		redelayRevealID: ld.redelay_reveal_id ?? null,
		keptSecrets: ld.kept_secrets ?? [],
		shareSubmitterIDs: ld.share_submitter_ids ?? [],
	};
}

export function liaiseSeats(ctx: PlanContext, plan: Plan, cl: CLState) {
	const { players, currentPlayerID } = ctx;

	const amPreparer = currentPlayerID === plan.preparer_id;
	const amPartner = currentPlayerID != null && cl.partnerID === currentPlayerID;
	const actors = planActors(plan, ctx.plans);
	/** Who fills the preparer's seat: the perform_steps winner if a demand handed it over. */
	const preparerSeatHolder = actors.deciderID;
	/** The seats the viewer fills, partner's first. */
	const mySeats: number[] = [];
	if (amPartner && cl.partnerID != null) mySeats.push(cl.partnerID);
	if (currentPlayerID != null && currentPlayerID === preparerSeatHolder) {
		mySeats.push(plan.preparer_id);
	}
	const amParticipant = mySeats.length > 0;
	/** Moving the meeting on is a step: whoever holds the preparer's seat presses it. */
	const canAdvance = mySeats.includes(plan.preparer_id);
	/** Seat-holders' names, for "waiting on …" copy — the preparer's seat shows its holder. */
	const holderName = playerName(players, preparerSeatHolder);
	const standingIn =
		currentPlayerID != null && currentPlayerID !== plan.preparer_id && currentPlayerID === preparerSeatHolder;

	// A reveal entry is keyed by seat; the preparer's seat names whoever fills it.
	const participants: { player_id: number; name_id: number }[] = [];
	participants.push({ player_id: plan.preparer_id, name_id: preparerSeatHolder });
	if (cl.partnerID != null) {
		participants.push({ player_id: cl.partnerID, name_id: cl.partnerID });
	}

	const keepSecretSubmittedIDs = new Set(cl.keptSecrets.map((ks) => ks.player_id));
	/** The first of the viewer's seats that hasn't kept a secret yet. */
	const activeKeepSeat = mySeats.find((seat) => !keepSecretSubmittedIDs.has(seat)) ?? null;
	/** The first of the viewer's seats that hasn't made a Things We Share pick yet. */
	const activeShareSeat = mySeats.find((seat) => !cl.shareSubmitterIDs.includes(seat)) ?? null;
	/** Who receives what the viewer's active Things We Share pick takes (take_gift): the
	 *  chooser, except from the preparer's seat, where a keep_assets winner receives it
	 *  in the preparer's place (the server's applyTakeGift). */
	const giftRecipientID = activeShareSeat === plan.preparer_id ? actors.recipientID : activeShareSeat;
	/** True when the viewer is acting for the preparer's seat and not their own. */
	const actingForPreparerSeat =
		mySeats.length > 0 && (activeKeepSeat ?? activeShareSeat ?? mySeats[0]) === plan.preparer_id && !amPreparer;

	return {
		amPreparer,
		amPartner,
		preparerSeatHolder,
		mySeats,
		amParticipant,
		canAdvance,
		holderName,
		standingIn,
		participants,
		keepSecretSubmittedIDs,
		activeKeepSeat,
		activeShareSeat,
		giftRecipientID,
		actingForPreparerSeat,
		/** Has every seat the viewer fills submitted keep-secret? */
		iKeptSecret: mySeats.length > 0 && activeKeepSeat == null,
		/** Whether the viewer has submitted their Things We Share choice, for every seat they fill.
		 *  Server-authoritative (from resolution_data) so a refresh mid-phase doesn't re-prompt. */
		iShared: mySeats.length > 0 && activeShareSeat == null,
	};
}

export type Seats = ReturnType<typeof liaiseSeats>;

/** The step the panel's error line is filed under (#lib/plans/stepLine): the phase, and which of the
 *  viewer's seats still owes it. The other side's submit changes neither. */
export function liaiseStep(cl: Pick<CLState, 'phase'>, seats: Pick<Seats, 'activeKeepSeat' | 'activeShareSeat'>) {
	return `${cl.phase}:${seats.activeKeepSeat}:${seats.activeShareSeat}`;
}

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function liaiseBody(
	aimSettled: boolean,
	seats: Pick<Seats, 'amParticipant' | 'amPreparer' | 'amPartner'>,
	phase: CLState['phase'],
) {
	// The demand's winner is still choosing who is met, or the viewer has no part: nothing to draw.
	if (!aimSettled || (!seats.amParticipant && !seats.amPreparer && !seats.amPartner)) return '';
	return phase || 'unknown';
}
