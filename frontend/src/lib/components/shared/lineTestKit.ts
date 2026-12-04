// Reads the Shake-Up's cost line and pip rows out of rendered markup (shared/CostLine.svelte and
// shared/TokenPips.svelte state what they draw in data-* attributes), so a test pins WHAT is drawn
// (the centre, how far it reaches, the move, the spender's pips, where CAN'T AFFORD stands, which
// stop is ringed and which is the large figure) and not the words or the pixels around it. The
// same idea as plans/pieceTestKit.ts for the difficulty piece.

export interface LineRead {
	kind: 'round' | 'past' | 'pay';
	/** Absent on a pay line, which runs 0 to hi and keeps no centre. */
	centre?: number;
	reach?: number;
	lo: number;
	hi: number;
	/** The large figure. */
	land: number;
	/** The ringed stop (where a move started from, or where a finished round did). */
	ring?: number;
	/** `solid:0..2`, `dashed:2..3`, in order (from..to). */
	moves: string[];
	/** The stops the spender's pips sit over. */
	pips: number[];
	/** The stop under CAN'T AFFORD, when it is within reach. */
	cantAfford?: number;
	/** The one-sentence text equivalent. */
	label: string;
	/** The numbers drawn under the line, left to right. */
	stops: number[];
}

const attr = (tag: string, name: string): string | undefined =>
	new RegExp(`\\sdata-${name}="([^"]*)"`).exec(tag)?.[1];
const num = (tag: string, name: string): number | undefined => {
	const v = attr(tag, name);
	return v == null ? undefined : Number(v);
};

/** Every cost line in the markup, in order. */
export function linesIn(html: string): LineRead[] {
	const out: LineRead[] = [];
	for (const m of html.matchAll(/<div[^>]*class="cost-line[ "][^>]*>/g)) {
		const tag = m[0];
		// The numbers are the line's own children: everything up to the next line or the end.
		const rest = html.slice((m.index ?? 0) + tag.length);
		const next = rest.search(/<div[^>]*class="cost-line[ "]/);
		const body = next < 0 ? rest : rest.slice(0, next);
		out.push({
			kind: attr(tag, 'kind') as LineRead['kind'],
			centre: num(tag, 'centre'),
			reach: num(tag, 'reach'),
			lo: Number(attr(tag, 'lo')),
			hi: Number(attr(tag, 'hi')),
			land: Number(attr(tag, 'land')),
			ring: num(tag, 'ring'),
			moves: attr(tag, 'moves')?.split(',') ?? [],
			pips: attr(tag, 'pips')?.split(',').map(Number) ?? [],
			cantAfford: num(tag, 'cant-afford'),
			label: /\saria-label="([^"]*)"/.exec(tag)?.[1] ?? '',
			stops: [...body.matchAll(/\sdata-stop="(-?\d+)"/g)].map((s) => Number(s[1])),
		});
	}
	return out;
}

/** The one line in the markup (throws on two: a screen draws one of a kind). */
export function lineIn(html: string): LineRead {
	const all = linesIn(html);
	if (all.length !== 1) throw new Error(`expected one cost line, found ${all.length}`);
	return all[0];
}

export interface PipRowRead {
	player: number;
	kinds: string[];
}

/** Every player's row of pips, in order. */
export function pipRowsIn(html: string): PipRowRead[] {
	return [...html.matchAll(/<li[^>]*class="pip-row[ "][^>]*>/g)].map((m) => ({
		player: Number(attr(m[0], 'player')),
		kinds: attr(m[0], 'kinds')?.split(',').filter(Boolean) ?? [],
	}));
}
