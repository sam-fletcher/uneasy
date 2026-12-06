// shakeUpReact.ts
// The Shake-Up's reaction and pay screens, as data. Pure (no Svelte, no state), so what the screen
// draws is unit-tested through numbers and not through markup. Ruled on design board r21
// (2026-12-03): the private decisions file, "Reacting to a Shake-Up spend".
//
// The server is authoritative. `splitMove` mirrors game.SplitShakeUpMove so the screen can say,
// before a pick is sent, what the stepper's number would do; the server then does the same sum
// again and a round's outcome is its own (game.ResolveShakeUpRound).

import type { ShakeUpPickView, ShakeUpRoundView } from '#lib/api/index.js';

/** A stepper value split into what it commits to and what it only answers. */
export interface Parts {
	/** Certain: raises the extra cost by this much. */
	raise: number;
	/** Certain: lowers the extra cost by this much. */
	lower: number;
	/** Conditional: cancels up to this many raises, if the round's total went up. */
	counterRaises: number;
	/** Conditional: cancels up to this many lowers, if the round's total went down. */
	counterLowers: number;
}

/** CAN'T AFFORD is the highest extra a round can leave. A spend already past it keeps its extra. */
export const ceiling = (start: number, cantAfford: number): number => Math.max(cantAfford, start);

/** A raise reaches CAN'T AFFORD and no further, a lower reaches 0 and no further. What is left of
 *  the move past an end is a counteract against the other direction; in the middle of the line a
 *  move is one certain amount. (game.SplitShakeUpMove, owner ruling 2026-12-03.) */
export function splitMove(move: number, start: number, cantAfford: number): Parts {
	if (move > 0) {
		const raise = Math.min(move, ceiling(start, cantAfford) - start);
		return { raise, lower: 0, counterRaises: 0, counterLowers: move - raise };
	}
	if (move < 0) {
		const lower = Math.min(-move, start);
		return { raise: 0, lower, counterRaises: -move - lower, counterLowers: 0 };
	}
	return { raise: 0, lower: 0, counterRaises: 0, counterLowers: 0 };
}

/** Parts of a pick that was already made (the server's view of it). */
export const partsOfPick = (p: Pick<ShakeUpPickView, 'raise' | 'lower' | 'counter' | 'counter_against'>): Parts => ({
	raise: p.raise,
	lower: p.lower,
	counterRaises: p.counter_against === 'raises' ? p.counter : 0,
	counterLowers: p.counter_against === 'lowers' ? p.counter : 0,
});

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** What a move does, in words and lower case, "&" joining a certain part to a counteract (the longest
 *  ", then" form measured 341px in a 343px body; "&" is 315px). Rejected: "Counteract by 2 if
 *  needed", which hides the condition. */
export function movePhrase(p: Parts): string {
	const certain = p.raise > 0 ? `raise by ${p.raise}` : p.lower > 0 ? `lower by ${p.lower}` : '';
	const counter =
		p.counterRaises > 0
			? `counteract up to ${p.counterRaises} ${plural(p.counterRaises, 'raise', 'raises')}`
			: p.counterLowers > 0
				? `counteract up to ${p.counterLowers} ${plural(p.counterLowers, 'lower', 'lowers')}`
				: '';
	if (certain && counter) return `${certain} & ${counter}`;
	return certain || counter || 'let it stand';
}

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The main button's label: always one line. */
export const mainLabel = (p: Parts): string => upper(movePhrase(p));

/** The extra cost a move leaves, if it takes effect (a counteract moves nothing by itself). */
export const landing = (start: number, p: Parts): number => start + p.raise - p.lower;

export type PipKind = 'full' | 'hold' | 'going' | 'spent' | 'unknown';

/** The row of pips for the player whose screen this is. Left to right: still held, held for a
 *  counteract (gold ring), about to be spent by the move set (hollow), spent in an earlier round
 *  (faint). The row empties from the right. */
export function ownPips(pool: number, spentBefore: number, p: Parts): PipKind[] {
	const going = p.raise + p.lower;
	const hold = p.counterRaises + p.counterLowers;
	const full = Math.max(0, pool - going - hold);
	return [
		...Array<PipKind>(full).fill('full'),
		...Array<PipKind>(Math.min(hold, pool)).fill('hold'),
		...Array<PipKind>(Math.min(going, pool)).fill('going'),
		...Array<PipKind>(spentBefore).fill('spent'),
	];
}

/** Another player's row while a round is open: what they still hold is dotted, since its fate isn't
 *  known until the reveal. */
export function sealedPips(pool: number, spentBefore: number): PipKind[] {
	return [...Array<PipKind>(pool).fill('unknown'), ...Array<PipKind>(spentBefore).fill('spent')];
}

/** A row nobody is deciding on (the spender's, or anyone's once the window has closed): the pips
 *  about to be paid are hollow, the rest full, the spent faint. */
export function settledPips(pool: number, spentBefore: number, going = 0): PipKind[] {
	const g = Math.min(going, pool);
	return [
		...Array<PipKind>(pool - g).fill('full'),
		...Array<PipKind>(g).fill('going'),
		...Array<PipKind>(spentBefore).fill('spent'),
	];
}

/** A row on the choice screen, before anything is announced: everything they hold is full, the spent
 *  faint, and for the chooser who has picked an option the one token announcing spends is going. */
export function announcePips(pool: number, spentBefore: number, staged: boolean): PipKind[] {
	return settledPips(pool, spentBefore, staged ? 1 : 0);
}

/** Tokens a player spent across the finished rounds of this spend. */
export function spentIn(rounds: ShakeUpRoundView[], playerID: number): number {
	let n = 0;
	for (const r of rounds) for (const pk of r.picks) if (pk.player_id === playerID) n += pk.spent ?? 0;
	return n;
}

/** One arrow on a line: from one stop to another. Solid is certain, dashed a counteract. */
export interface Arrow {
	from: number;
	to: number;
	dashed: boolean;
	/** Whose colour it is drawn in; null for the viewer's own move (their own colour). */
	playerID: number | null;
	/** Where it sits across the line: on it, just above it (raises) or just below it (lowers). */
	lane: 'on' | 'above' | 'below';
}

/** The arrows of your own move on the live line. A lower that runs on into a counteract has two
 *  heads; so does a raise that runs on past CAN'T AFFORD. */
export function moveArrows(start: number, p: Parts, playerID: number | null): Arrow[] {
	const out: Arrow[] = [];
	const arrow = (from: number, to: number, dashed: boolean) => out.push({ from, to, dashed, playerID, lane: 'on' });
	if (p.raise > 0) arrow(start, start + p.raise, false);
	if (p.counterLowers > 0) arrow(start + p.raise, start + p.raise + p.counterLowers, true);
	if (p.lower > 0) arrow(start, start - p.lower, false);
	if (p.counterRaises > 0) arrow(start - p.lower, start - p.lower - p.counterRaises, true);
	return out;
}

/** The arrows of a finished round, chained: the raises climb from where it started, just above the
 *  line; the lowers (and counteracts against raises) come down from there, just below it; and a
 *  counteract against lowers climbs back, above. A pick only draws what took effect: `spent` caps
 *  what it drew. The chain is also held between 0 and CAN'T AFFORD, the ends the cost can't pass,
 *  so two raises that together would run past the end draw only as far as the end. */
export function roundArrows(r: ShakeUpRoundView, cantAfford: number): Arrow[] {
	const out: Arrow[] = [];
	const split = r.picks.map((pk) => {
		const parts = partsOfPick(pk);
		const certain = parts.raise + parts.lower;
		const used = pk.spent ?? certain + parts.counterRaises + parts.counterLowers;
		const effective = Math.min(certain, used);
		return { pk, parts, effective, counter: Math.max(0, used - effective) };
	});
	const top = Math.max(cantAfford, r.start_extra);
	let pos = r.start_extra;
	const step = (by: number, dashed: boolean, pk: ShakeUpPickView, lane: Arrow['lane']) => {
		const to = Math.min(top, Math.max(0, pos + by));
		if (to === pos) return;
		out.push({ from: pos, to, dashed, playerID: pk.player_id, lane });
		pos = to;
	};
	for (const s of split) if (s.parts.raise > 0 && s.effective > 0) step(s.effective, false, s.pk, 'above');
	for (const s of split) if (s.parts.lower > 0 && s.effective > 0) step(-s.effective, false, s.pk, 'below');
	for (const s of split) if (s.counter > 0 && s.parts.counterRaises > 0) step(-s.counter, true, s.pk, 'below');
	for (const s of split) if (s.counter > 0 && s.parts.counterLowers > 0) step(s.counter, true, s.pk, 'above');
	return out;
}

/** What a line draws, in stops. Pure: the component only places these. */
export interface LineModel {
	/** The live round's line, a finished round's, or the spender's THE EXTRA COST. */
	kind: 'round' | 'past' | 'pay';
	/** The stop at the middle of the line: where the round started. */
	centre: number;
	/** How many stops each side of the centre (a round line is symmetric; a pay line runs 0 to hi). */
	reach: number;
	lo: number;
	hi: number;
	arrows: Arrow[];
	/** The old stop, ringed, when a move shifts the cost. */
	ring: number | null;
	/** The large figure: where the cost stands, or where your move would put it. */
	land: number;
	/** The spender's pips: the stops she would pay to reach, full. */
	pips: number[];
	/** The first stop she can't pay, drawn as an empty pip under "CAN'T AFFORD". Null when out of reach. */
	cantAfford: number | null;
}

const within = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;

/** The live round's line, centred where the round started and as wide as your tokens reach. */
export function roundLine(o: {
	start: number;
	cantAfford: number;
	/** The tokens you hold: how many stops you reach each side. */
	reach: number;
	parts: Parts;
	playerID: number | null;
}): LineModel {
	const reach = Math.max(1, o.reach);
	const lo = o.start - reach;
	const hi = o.start + reach;
	const land = landing(o.start, o.parts);
	const pips: number[] = [];
	for (let v = Math.max(lo, 1); v <= Math.min(hi, o.cantAfford - 1); v++) pips.push(v);
	return {
		kind: 'round',
		centre: o.start,
		reach,
		lo,
		hi,
		arrows: moveArrows(o.start, o.parts, o.playerID),
		ring: land !== o.start ? o.start : null,
		land,
		pips,
		cantAfford: within(o.cantAfford, lo, hi) && o.cantAfford >= 1 ? o.cantAfford : null,
	};
}

/** A finished round's line, centred where it started and as wide as its arrows (and where it ended). */
export function pastLine(r: ShakeUpRoundView, cantAfford: number): LineModel {
	const arrows = roundArrows(r, cantAfford);
	let reach = Math.max(1, Math.abs(r.end_extra - r.start_extra));
	for (const a of arrows) reach = Math.max(reach, Math.abs(a.from - r.start_extra), Math.abs(a.to - r.start_extra));
	return {
		kind: 'past',
		centre: r.start_extra,
		reach,
		lo: r.start_extra - reach,
		hi: r.start_extra + reach,
		arrows,
		ring: r.end_extra !== r.start_extra ? r.start_extra : null,
		land: r.end_extra,
		pips: [],
		cantAfford: null,
	};
}

/** The spender's THE EXTRA COST: a line from 0 to her remaining tokens, evenly spaced, her pips over
 *  the numbers she'd pay. When the cost is past what she holds it runs on to the extra, where the
 *  first stop she can't pay is drawn. */
export function payLine(o: { extra: number; pool: number }): LineModel {
	const hi = Math.max(1, o.pool, o.extra);
	const pips: number[] = [];
	for (let v = 1; v <= Math.min(o.extra, o.pool); v++) pips.push(v);
	return {
		kind: 'pay',
		centre: hi / 2,
		reach: hi / 2,
		lo: 0,
		hi,
		arrows: [],
		ring: null,
		land: o.extra,
		pips,
		cantAfford: o.extra > o.pool ? o.pool + 1 : null,
	};
}

/** The line's one-sentence text equivalent, for a screen reader: "Cost 1 extra. Your move lowers it to
 *  0 and counteracts up to 1 raise. carol can pay up to 2." `move` is absent on a copy (nobody's
 *  pick is drawn on one). */
export function lineSentence(o: {
	extra: number;
	spender: string;
	spenderPool: number;
	start?: number;
	parts?: Parts;
}): string {
	const bits: string[] = [`Cost ${o.extra} extra.`];
	const p = o.parts;
	if (p && o.start != null && movePhrase(p) !== 'let it stand') {
		const acts: string[] = [];
		const land = landing(o.start, p);
		if (p.raise > 0) acts.push(`raises it to ${land}`);
		if (p.lower > 0) acts.push(`lowers it to ${land}`);
		if (p.counterRaises > 0)
			acts.push(`counteracts up to ${p.counterRaises} ${plural(p.counterRaises, 'raise', 'raises')}`);
		if (p.counterLowers > 0)
			acts.push(`counteracts up to ${p.counterLowers} ${plural(p.counterLowers, 'lower', 'lowers')}`);
		bits.push(`Your move ${acts.join(' and ')}.`);
	}
	bits.push(`${o.spender} can pay up to ${o.spenderPool}.`);
	return bits.join(' ');
}
