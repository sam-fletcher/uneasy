// Reads the difficulty piece out of rendered markup (shared/DifficultyPiece.svelte states what
// it draws in data-* attributes), so a panel test pins WHAT is shown (the number, the end the
// rank fills from, where it stops, what pushes it) and not the words around it. Round 20 took the
// sentences of arithmetic out; a test that quoted them would have to be rewritten with every
// reword, and could pass on a screen that draws the wrong thing.

export interface PieceRead {
	value: number;
	base: number;
	/** Absent for a difficulty no rank sets (Make Introductions). */
	from?: 'easy' | 'hard';
	stop?: number;
	track?: string;
	rank?: number;
	rankPlayer?: number;
	/** What stands for the push: one bracket, or a short tick (changes that cancel; no stop at all). */
	mark?: 'bracket' | 'tick';
	/** The ringed number, when something moved the difficulty off the stop. */
	ring?: number;
	/** `cause:change` for each push, in order: `artifacts:2`, `gap:1`, `vote:-1`. */
	pushes: string[];
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`\\sdata-${name}="([^"]*)"`).exec(tag)?.[1];

/** Every piece in the markup, in order. */
export function piecesIn(html: string): PieceRead[] {
	const out: PieceRead[] = [];
	for (const m of html.matchAll(/<(?:div|span)[^>]*class="piece[ "][^>]*>/g)) {
		const tag = m[0];
		const num = (n: string) => (attr(tag, n) == null ? undefined : Number(attr(tag, n)));
		out.push({
			value: Number(attr(tag, 'value')),
			base: Number(attr(tag, 'base')),
			from: attr(tag, 'from') as PieceRead['from'],
			stop: num('stop'),
			track: attr(tag, 'track'),
			rank: num('rank'),
			rankPlayer: num('rank-player'),
			mark: attr(tag, 'mark') as PieceRead['mark'],
			ring: num('ring'),
			pushes: attr(tag, 'pushes')?.split(',') ?? [],
		});
	}
	return out;
}

/** The one piece in the markup, or null if there is none. Throws on two: a panel draws one. */
export function pieceIn(html: string): PieceRead | null {
	const all = piecesIn(html);
	if (all.length > 1) throw new Error(`expected one difficulty piece, found ${all.length}`);
	return all[0] ?? null;
}

/** The closed rows of a DifficultyList: each row's difficulty, in order, with the chosen row's
 *  `open` flag. The row's title is whatever its snippet drew. */
export function listRowsIn(html: string): { value: number | null; open: boolean }[] {
	return [...html.matchAll(/<button[^>]*class="[^"]*difficulty-row[^"]*"[^>]*>/g)].map((m) => {
		const v = /\sdata-value="(\d+)"/.exec(m[0])?.[1];
		return { value: v == null ? null : Number(v), open: /aria-pressed="true"/.test(m[0]) };
	});
}
