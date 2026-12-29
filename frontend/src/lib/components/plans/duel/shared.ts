// Shared types + display helpers for the propose-duel sub-components.

import type { Asset, DuelStake, DuelBout, DuelStateResponse } from '#lib/api/index.js';
import { assetName } from '../shared';

/** A player's main character: their default duellist. */
export function mainCharacterOf(assets: Asset[], playerID: number | null): Asset | null {
	if (playerID == null) return null;
	return (
		assets.find((a) => a.owner_id === playerID && a.asset_type === 'peer' && a.is_main_character && !a.is_destroyed) ??
		null
	);
}

/** Whoever duels for a side: the elected champion, else their main character. Null only
 *  for a player with no peer at all. */
export function duelerOf(assets: Asset[], playerID: number | null, champID: number | null): Asset | null {
	return champID != null ? (assets.find((a) => a.id === champID) ?? null) : mainCharacterOf(assets, playerID);
}

export type DuelRes = {
	duelType: string;
	phase: string;
	initiativeID: number | null;
	prepChampID: number | null;
	targChampID: number | null;
	prepChampDeclared: boolean;
	targChampDeclared: boolean;
	currentBout: number;
};

// Per-stake display string. While unresolved we show "hidden" or
// "hidden dN" (visible only to the stake's owner — backend redacts
// hidden_die for opponents). Once resolved, dig the rolled die out of
// the bout this stake participated in.
export function stakeLabel(s: DuelStake, assets: Asset[], bouts: DuelBout[]): string {
	const nm = assetName(assets, s.asset_id);
	if (s.is_resolved) {
		for (const b of bouts) {
			if (b.declarer_stake_id === s.id && b.declarer_die != null) {
				return `${nm} — ${b.declarer_die}${b.is_match ? ' (set aside)' : ''}`;
			}
			if (b.responder_stake_id === s.id && b.responder_die != null) {
				return `${nm} — ${b.responder_die}${b.is_match ? ' (set aside)' : ''}`;
			}
		}
		return `${nm} — resolved`;
	}
	if (s.hidden_die != null) {
		return `${nm} — hidden d${s.hidden_die}`;
	}
	return `${nm} — hidden`;
}

/** A die waiting in the tray, and whose it is (the player whose stake it came from). */
export type SetAsideDie = { die: number; ownerID: number };

// The one place the carryover rule lives: tied dice pile up and go to the winner
// of the next non-tie bout. `pending` keeps each die's owner so the tray can show
// whose it is; computeAccumulated drops it for the callers that only count.
function accumulate(
	bouts: DuelBout[],
	preparerID: number | null,
): { prep: number[]; targ: number[]; pending: SetAsideDie[] } {
	const prep: number[] = [];
	const targ: number[] = [];
	let pending: SetAsideDie[] = [];
	if (preparerID == null) return { prep, targ, pending };
	for (const b of bouts) {
		if (b.declarer_die == null || b.responder_die == null) continue;
		if (b.is_match) {
			pending.push({ die: b.declarer_die, ownerID: b.declarer_id }, { die: b.responder_die, ownerID: b.responder_id });
			continue;
		}
		if (b.winner_id == null) continue;
		const gained = [b.declarer_die, b.responder_die, ...pending.map((d) => d.die)];
		pending = [];
		if (b.winner_id === preparerID) prep.push(...gained);
		else targ.push(...gained);
	}
	return { prep, targ, pending };
}

// Accumulated dice per side, matching backend carryover: ties accumulate
// into `pending` and go to the winner of the next non-tie bout.
export function computeAccumulated(
	bouts: DuelBout[],
	preparerID: number | null,
): { prep: number[]; targ: number[]; pending: number[] } {
	const { prep, targ, pending } = accumulate(bouts, preparerID);
	return { prep, targ, pending: pending.map((d) => d.die) };
}

/** The dice in the tray right now (tied, waiting for the next bout's winner), each with its owner. */
export function setAsideDice(bouts: DuelBout[], preparerID: number | null): SetAsideDie[] {
	return accumulate(bouts, preparerID).pending;
}

// ── The bouts screen (Round 11, "The duel's bouts") ─────────────────────────
// Everything the two-column screen decides lives here as pure functions, so a
// test can pin it without rendering: which die is won, lost or tied, the score
// in words, and the finished line.

/** Where one die stands. A die's colour on the bouts screen is this and nothing else. */
export type DieStatus = 'play' | 'won' | 'lost' | 'tied';

/** One side's die in a resolved bout. */
export type PlayedDie = {
	stakeID: number;
	die: number;
	status: Exclude<DieStatus, 'play'>;
	/** Set on the die that opened the bout: the call it made. Explains why a lower die won. */
	opened: 'high' | 'low' | null;
};

/** A resolved bout as the two columns draw it: the preparer's die, the opponent's die. */
export type PlayedRow = { boutNumber: number; prep: PlayedDie; targ: PlayedDie };

/**
 * The resolved bouts in order, each as a row of the preparer's die and the
 * opponent's. A bout counts once both dice are known and it has a result (a tie,
 * or a winner), the same test `accumulate` applies, so the screen and the score
 * never disagree about which bouts happened. A tie stays TIED for good: a later
 * bout claiming the dice changes the score, not the die's word.
 */
export function playedRows(bouts: DuelBout[], preparerID: number | null): PlayedRow[] {
	const rows: PlayedRow[] = [];
	for (const b of bouts) {
		if (b.declarer_die == null || b.responder_die == null || b.responder_stake_id == null) continue;
		if (!b.is_match && b.winner_id == null) continue;
		const statusOf = (playerID: number): PlayedDie['status'] =>
			b.is_match ? 'tied' : b.winner_id === playerID ? 'won' : 'lost';
		const declarer: PlayedDie = {
			stakeID: b.declarer_stake_id,
			die: b.declarer_die,
			status: statusOf(b.declarer_id),
			opened: b.declaration ?? 'high',
		};
		const responder: PlayedDie = {
			stakeID: b.responder_stake_id,
			die: b.responder_die,
			status: statusOf(b.responder_id),
			opened: null,
		};
		const declarerIsPrep = b.declarer_id === preparerID;
		rows.push({
			boutNumber: b.bout_number,
			prep: declarerIsPrep ? declarer : responder,
			targ: declarerIsPrep ? responder : declarer,
		});
	}
	return rows;
}

/** Under each name: how many dice that side has won, counting set-aside dice a later bout claimed. */
export function scoreWords(won: number): string {
	if (won <= 0) return 'no dice won';
	return `${won} ${won === 1 ? 'die' : 'dice'} won`;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** A small count in words ("the two tied dice"); past ten, digits. */
export function countWord(n: number): string {
	return NUMBER_WORDS[n] ?? String(n);
}

/**
 * The finished line's parts, once the bouts are over: what each side won and how
 * many dice were lost on a tie. The caller puts the names in, since a name is a
 * coloured component and not a string: "Bouts: hal won 2 dice, ivy won 4, 2 lost
 * on a tie". `lost` is null when no dice were lost, so the clause is left out.
 */
export function boutsSummary(
	bouts: DuelBout[],
	preparerID: number | null,
): { prep: string; targ: string; lost: string | null } {
	const { prep, targ, pending } = computeAccumulated(bouts, preparerID);
	const dice = (n: number) => (n === 0 ? 'no dice' : n === 1 ? '1 die' : `${n} dice`);
	return {
		prep: `won ${dice(prep.length)}`,
		// The second clause drops the noun: "hal won 2 dice, ivy won 4".
		targ: `won ${targ.length === 0 ? 'no dice' : targ.length}`,
		lost: pending.length > 0 ? `${pending.length} lost on a tie` : null,
	};
}

/** Which body the panel draws under its card, read by its `{#if}` chain: the card settles the next one
 *  in when this changes right after the viewer's own move (shared/StepCell.svelte). '' is none of its
 *  own, as while the dice are out. A finished pick leaves it as it was. */
export function duelBody(aimSettled: boolean, phase: DuelRes['phase']) {
	// The demand's winner is still choosing who is duelled.
	if (!aimSettled) return '';
	return phase || 'setup';
}

/** The duel as a move's message carries it (what everyone may see), with what only this page's own reads
 *  have shown its viewer put back, matched by id: the message leaves out every unresolved die, the viewer's
 *  own included, and in setup it leaves out the stakes altogether, so an empty list there says nothing about
 *  them. Nothing already on screen may go out. */
export function withHeldDice(carried: DuelStateResponse, held: DuelStateResponse | null): DuelStateResponse {
	const stakes = new Map(held?.stakes.map((s) => [s.id, s]));
	const bouts = new Map(held?.bouts.map((b) => [b.id, b]));
	return {
		...carried,
		stakes:
			carried.stakes.length === 0
				? (held?.stakes ?? [])
				: carried.stakes.map((s) => ({ ...s, hidden_die: s.hidden_die ?? stakes.get(s.id)?.hidden_die ?? null })),
		bouts: carried.bouts.map((b) => ({
			...b,
			declarer_die: b.declarer_die ?? bouts.get(b.id)?.declarer_die ?? null,
			responder_die: b.responder_die ?? bouts.get(b.id)?.responder_die ?? null,
		})),
	};
}
