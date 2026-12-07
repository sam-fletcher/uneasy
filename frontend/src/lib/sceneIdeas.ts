// The scene-setup form's ideas, and the order the reroll walks them in.
//
// An idea only inspires; it is never stored on the scene. The server builds the
// list (handler/scene_ideas.go) and owns every hidden-information rule, so
// nothing here filters: this file only orders what it is given.
//
// The walk (DECISIONS, "Setting a scene: prompts and suggestions"): each round,
// every kind that still has an idea unseen gives one, in a fresh shuffle of the
// kinds. A kind that has shown everything sits out until every kind has, then
// everything starts over. Within an asset kind, every asset gives one note before
// any gives a second. So the rare kinds (a law, a rumor, a Tone) all show in the
// first rounds, and the big asset pools fill the later ones, in proportion to
// their size, with no weighting sum.

/** One idea. Mirrors handler.SceneIdea. */
export interface SceneIdea {
	/** An asset's type, or law, rumor, tone, plan; row1 / follow in those modes. */
	kind: string;
	/** Unique within a response. */
	key: string;
	text: string;
	/** Asset ideas only: the asset, so every asset can take a turn before any takes two. */
	asset_id?: number;
	/** Asset ideas only: the span of `text` the client draws in italics. */
	asset_name?: string;
	/** Plan ideas only: the preparer when it is not the focus player, so their name is drawn in their colour. */
	player_id?: number;
}

/** The response of GET /tables/{id}/scene-ideas. */
export interface SceneIdeas {
	mode: 'row1' | 'follow' | 'open';
	ideas: SceneIdea[];
}

type Rng = () => number;

/** A Fisher–Yates copy; `rng` is injectable so a test can pin the order. */
function shuffled<T>(items: readonly T[], rng: Rng): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** What one kind has left to show, and how it hands the next one out. */
interface KindQueue {
	remaining: () => number;
	take: () => SceneIdea;
}

function queueFor(ideas: SceneIdea[], rng: Rng): KindQueue {
	// An asset kind: group by asset. A pass gives every asset (that still has a
	// note) one note, in a fresh shuffle of the assets, before the next pass.
	if (ideas.every((i) => i.asset_id != null)) {
		const byAsset = new Map<number, SceneIdea[]>();
		for (const idea of shuffled(ideas, rng)) {
			const list = byAsset.get(idea.asset_id!) ?? [];
			list.push(idea);
			byAsset.set(idea.asset_id!, list);
		}
		let pass: number[] = [];
		let left = ideas.length;
		return {
			remaining: () => left,
			take: () => {
				if (pass.length === 0) {
					pass = shuffled(
						[...byAsset.entries()].filter(([, notes]) => notes.length > 0).map(([id]) => id),
						rng,
					);
				}
				const idea = byAsset.get(pass.shift()!)!.pop()!;
				left--;
				return idea;
			},
		};
	}
	const pool = shuffled(ideas, rng);
	return { remaining: () => pool.length, take: () => pool.pop()! };
}

/**
 * One full cycle: every idea exactly once, in the walk's order. No idea repeats
 * before the list is exhausted, because this is a permutation of it.
 */
export function walkOrder(ideas: readonly SceneIdea[], rng: Rng = Math.random): SceneIdea[] {
	const byKind = new Map<string, SceneIdea[]>();
	for (const idea of ideas) {
		const list = byKind.get(idea.kind) ?? [];
		list.push(idea);
		byKind.set(idea.kind, list);
	}
	const queues = new Map([...byKind].map(([kind, list]) => [kind, queueFor(list, rng)] as const));

	const out: SceneIdea[] = [];
	while (out.length < ideas.length) {
		// A kind with nothing unseen sits this round out, and the ones that do have
		// something go in a fresh order.
		const round = shuffled(
			[...queues].filter(([, q]) => q.remaining() > 0).map(([kind]) => kind),
			rng,
		);
		for (const kind of round) out.push(queues.get(kind)!.take());
	}
	return out;
}

/** A walk over the ideas that never runs out: the end of a cycle starts a new one. */
export interface IdeaWalk {
	/** The idea on show; null when there are none. */
	current: () => SceneIdea | null;
	/** Step to the next idea and return it. */
	next: () => SceneIdea | null;
}

export function createIdeaWalk(ideas: readonly SceneIdea[], rng: Rng = Math.random): IdeaWalk {
	let order = walkOrder(ideas, rng);
	let at = 0;
	return {
		current: () => order[at] ?? null,
		next: () => {
			if (order.length === 0) return null;
			at++;
			if (at >= order.length) {
				// Everything has been seen: start over. The new cycle must not open on
				// the idea the last one closed on, or the button looks broken.
				const last = order[order.length - 1];
				order = walkOrder(ideas, rng);
				if (order.length > 1 && order[0].key === last.key) [order[0], order[1]] = [order[1], order[0]];
				at = 0;
			}
			return order[at];
		},
	};
}
