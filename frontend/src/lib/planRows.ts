// The words on the preparation step's twelve rows: the delay beside the chevron,
// the reason a plan can't be picked and its one plain sentence, and the names of
// the rank marks. Owner's ruling, "Preparing a plan" (2026-11-29, canvas page r10).
//
// The server sends a CODE per reason (handler/eligibility.go ineligibleCode) and
// the client words it, so the sentences live here and nowhere else. They never
// say "token": "it frees up once every Knowledge plan has been prepared" is
// knowingly a shade early (strictly, at the next rank update after that), because
// the extra clause explains little.
//
// WHO THE SENTENCES ARE ABOUT. The step is the FOCUS player's, and a watcher sees
// a 1:1 copy of it, so each sentence is about the subject: "you" for the focus
// player looking at their own step, their name for anyone watching. The preparer
// here is always the focus player: Make Demands' stand-in and keep-assets winner
// only exist while a plan resolves, never at preparation.

import type {
	IneligibleCode,
	IneligiblePlan,
	Plan,
	PlanToken,
	PlanType,
	RankMark,
	Ranking,
	RankingCategory,
} from '#lib/api/index.js';
import { PLAN_DELAY, PLAN_SHORT, FINAL_ROW } from '#lib/components/plans/shared.js';

export const TRACK_LABEL: Record<RankingCategory, string> = {
	power: 'Power',
	knowledge: 'Knowledge',
	esteem: 'Esteem',
};

// ── The delay beside the chevron ─────────────────────────────────────────────

export interface DelayWord {
	text: string;
	/** The orange "⚠ FINALE" warning, drawn with its mark. */
	warn: boolean;
}

/**
 * The delay word for a plan the player can pick: "4 ROWS"; "BY VOTE" for Make War
 * and Clandestinely Liaise, whose dice are set to a face rather than rolled;
 * "AT TARGET" for Make Demands, which resolves just before the plan it targets.
 * "FINALE" replaces it where the plan would spend the Explosive Finale.
 * (The words are upper-cased by the status-word style, not here.)
 */
export function delayWord(planType: PlanType, finaleBonus: boolean): DelayWord {
	if (finaleBonus) return { text: 'Finale', warn: true };
	switch (PLAN_DELAY[planType]) {
		case -1:
			return { text: planType === 'make_demands' ? 'At target' : 'By vote', warn: false };
		default:
			return { text: `${PLAN_DELAY[planType]} rows`, warn: false };
	}
}

// ── Why a plan can't be picked ───────────────────────────────────────────────

/** The word beside the chevron on a faint row. */
export const REASON_WORD: Record<IneligibleCode, string> = {
	cant_fit: "Can't fit",
	blocked: 'Blocked',
	prepared: 'Prepared',
	no_target: 'No target',
	censured: 'Censured',
	attempted: 'Attempted',
	// Not in the ruling's list: a player is never without peers in play, and the
	// server keeps a code so the response never carries a blank.
	no_peers: 'No peers',
	unranked: 'Unranked',
};

/** A sentence is plain text and player names, which the component draws in colour. */
export type ReasonPart = string | { playerID: number };

export interface ReasonInput {
	code: IneligibleCode;
	planType: PlanType;
	/** Whose step this is: the focus player. */
	subjectID: number;
	/** True on the subject's own screen: "you" in the facts, not their name. A watcher's copy of
	 *  that screen names them (design principle 10). */
	isYou: boolean;
	currentRow: number;
	endingMode: string | null;
	tokens: PlanToken[];
	rankings: Ranking[];
	plans: Plan[];
}

function rankOf(rankings: Ranking[], category: RankingCategory, playerID: number): number | null {
	const r = rankings.find((x) => x.category === category && x.player_id === playerID);
	return r ? r.rank : null;
}

/** Joins strings and players into the parts of one sentence. */
function sentence(...bits: (ReasonPart | ReasonPart[])[]): ReasonPart[] {
	const out: ReasonPart[] = [];
	for (const bit of bits.flat()) {
		const last = out[out.length - 1];
		if (typeof bit === 'string' && typeof last === 'string') out[out.length - 1] = last + bit;
		else out.push(bit);
	}
	return out;
}

/**
 * The one plain sentence a faint row opens on. `track` is the plan's track.
 * Source of the rules it states: the book's plan sheets (a plan is prepared once
 * per player until the sheet is full; a higher-ranked player's token blocks those
 * below them) and the ending modes (a plan past row 13 under a Smooth Landing; one
 * Explosive Finale plan each). They mirror handler/eligibility.go and
 * handler/finale.go, which stay the authority at prepare time.
 */
export function reasonParts(input: ReasonInput, track: RankingCategory): ReasonPart[] {
	const { code, planType, subjectID, isYou, currentRow, endingMode, tokens, rankings, plans } = input;
	const name = PLAN_SHORT[planType];
	const trackName = TRACK_LABEL[track];
	const who: ReasonPart = isYou ? 'you' : { playerID: subjectID };
	const Who: ReasonPart = isYou ? 'You' : { playerID: subjectID };
	const whose: ReasonPart[] = isYou ? ['your'] : [{ playerID: subjectID }, '’s'];
	const Whose: ReasonPart[] = isYou ? ['Your'] : [{ playerID: subjectID }, '’s'];
	const their: ReasonPart = isYou ? 'your' : 'their';

	switch (code) {
		case 'no_target':
			// Before anything is on the record there is simply nothing to demand
			// against; after, say what rules the plans out (Make Demands can't aim at
			// the preparer's own plans, a war, another demand, or a plan already
			// demanded against).
			if (!plans.some((p) => p.status !== 'cancelled')) {
				return sentence('Nothing has been prepared yet, so there is no plan to demand against.');
			}
			return sentence(
				'No plan on the record can take a demand right now. Every plan still to resolve is ',
				whose,
				' own, a war, a demand, or already has one.',
			);

		case 'prepared': {
			const mine = plans
				.filter((p) => p.preparer_id === subjectID && p.plan_type === planType && p.status !== 'cancelled')
				.sort((a, b) => b.prepared_at_row - a.prepared_at_row)[0];
			return sentence(
				Who,
				mine ? ` prepared this plan on row ${mine.prepared_at_row}. ` : ' already prepared this plan. ',
				Who,
				` can prepare it again once every ${trackName} plan has been prepared.`,
			);
		}

		case 'blocked': {
			// The holder who outranks the subject: the highest-ranked, if several do.
			const mine = rankOf(rankings, track, subjectID);
			let holder: number | null = null;
			let best = Infinity;
			for (const t of tokens) {
				if (t.plan_type !== planType) continue;
				const r = rankOf(rankings, track, t.player_id);
				if (r != null && (mine == null || r < mine) && r < best) {
					best = r;
					holder = t.player_id;
				}
			}
			return sentence(
				holder != null ? { playerID: holder } : 'A higher-ranked player',
				` prepared it first and outranks `,
				who,
				` on ${trackName}. `,
				`It frees up once every ${trackName} plan has been prepared.`,
			);
		}

		case 'cant_fit': {
			const row = PLAN_DELAY[planType] === -1 ? null : currentRow + PLAN_DELAY[planType];
			const lands =
				row != null && row > FINAL_ROW
					? `Lands on row ${row}, past the end of the record. `
					: 'Its delay would land it past the end of the record. ';
			if (endingMode === 'smooth_landing') {
				return sentence(lands, 'Under a Smooth Landing no plan may land there.');
			}
			if (endingMode === 'explosive_finale') {
				return sentence(lands, Whose, ' one Explosive Finale plan is already spent.');
			}
			return sentence(lands, 'The table hasn’t settled how the game ends yet.');
		}

		case 'censured':
			return sentence(Whose, ' Spread Propaganda was censured, so ', their, " next plan can't be an Esteem plan.");

		case 'attempted':
			return sentence(
				Whose,
				` ${name} fell through on this row: its delay vote put it past the end of the record. `,
				// An instruction, so a watcher's copy keeps the actor's words.
				'Try it again on a later row, or prepare a different plan.',
			);

		case 'no_peers':
			return sentence('A player without peers can’t prepare plans.');

		case 'unranked':
			return sentence(Whose, ` ranking on ${trackName} couldn’t be found.`);

		default:
			// A code this build doesn't know (a new client against an old server, or
			// the reverse, while a deploy lands): never an empty paragraph.
			return sentence('This plan can’t be prepared right now.');
	}
}

/** The plain text of a sentence, for tests and an aria-label. */
export function reasonText(parts: ReasonPart[], nameOf: (id: number) => string): string {
	return parts.map((p) => (typeof p === 'string' ? p : nameOf(p.playerID))).join('');
}

/** A faint row's code, or the generic one if a newer server sends one this build doesn't know. */
export function reasonWordFor(ineligible: IneligiblePlan): string {
	return REASON_WORD[ineligible.code] ?? "Can't prepare";
}

// ── The rank mark ────────────────────────────────────────────────────────────

const NUMBER_WORD = ['no', 'one', 'two', 'three', 'four'];

/**
 * The accessible name of a rank mark, which is drawn as a bare arrow or equals
 * sign. About the next rank update only, and worded for any viewer (a watcher
 * reads the focus player's marks).
 */
export function rankMarkName(mark: RankMark, shift: number): string {
	const places = (n: number) => `${NUMBER_WORD[n] ?? n} place${n === 1 ? '' : 's'}`;
	switch (mark) {
		case 'up':
			return `Climbs ${places(shift)} at the next rank update`;
		case 'down':
			return `Falls ${places(shift)} at the next rank update, even so`;
		case 'hold':
			return 'Defends your rank at the next rank update; it stops a fall';
		default:
			return '';
	}
}
