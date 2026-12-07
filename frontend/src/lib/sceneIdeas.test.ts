import { describe, expect, it } from 'vitest';
import { createIdeaWalk, walkOrder, type SceneIdea } from './sceneIdeas';

// A deterministic generator, so a failure names a seed rather than "sometimes".
function seeded(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

const idea = (kind: string, key: string, asset_id?: number): SceneIdea => ({ kind, key, text: key, asset_id });
const asset = (kind: string, assetID: number, notes: number) =>
	Array.from({ length: notes }, (_, n) => idea(kind, `${kind}${assetID}n${n}`, assetID));

describe('walkOrder', () => {
	it('shows every idea exactly once before any repeats', () => {
		const ideas = [...asset('peer', 1, 3), ...asset('peer', 2, 2), idea('law', 'law1'), idea('tone', 'tone1')];
		for (const seed of SEEDS) {
			const order = walkOrder(ideas, seeded(seed));
			expect(order.map((i) => i.key).sort()).toEqual(ideas.map((i) => i.key).sort());
		}
	});

	it('lets every kind with something unseen give one each round', () => {
		// Eight kinds, so the rare ones all show in the first eight steps.
		const kinds = ['peer', 'holding', 'artifact', 'resource'];
		const ideas = [
			...kinds.flatMap((k, i) => asset(k, i + 1, 4)),
			idea('law', 'law1'),
			idea('rumor', 'rumor1'),
			idea('tone', 'tone1'),
			idea('plan', 'plan1'),
		];
		for (const seed of SEEDS) {
			const first8 = walkOrder(ideas, seeded(seed))
				.slice(0, 8)
				.map((i) => i.kind);
			expect(new Set(first8).size).toBe(8);
		}
	});

	it('sits a used-up kind out until every kind has shown everything', () => {
		// law has one idea, peer has five: after the first round only peers remain.
		const ideas = [idea('law', 'law1'), ...asset('peer', 1, 5)];
		for (const seed of SEEDS) {
			const order = walkOrder(ideas, seeded(seed));
			expect(
				order
					.slice(0, 2)
					.map((i) => i.kind)
					.sort(),
			).toEqual(['law', 'peer']);
			expect(order.slice(2).every((i) => i.kind === 'peer')).toBe(true);
		}
	});

	it("holds an asset's second note until every asset of its kind has shown one", () => {
		// Three peers with two notes each: the first three peer ideas are three
		// different peers; only then may one repeat.
		const ideas = [...asset('peer', 1, 2), ...asset('peer', 2, 2), ...asset('peer', 3, 2)];
		for (const seed of SEEDS) {
			const ids = walkOrder(ideas, seeded(seed)).map((i) => i.asset_id);
			expect(new Set(ids.slice(0, 3)).size).toBe(3);
			expect(new Set(ids.slice(3, 6)).size).toBe(3);
		}
	});

	it('keeps that fairness when assets have unequal notes', () => {
		const ideas = [...asset('holding', 1, 3), ...asset('holding', 2, 1)];
		for (const seed of SEEDS) {
			const ids = walkOrder(ideas, seeded(seed)).map((i) => i.asset_id);
			// Pass 1 is assets 1 and 2 in some order; the rest is asset 1 alone.
			expect(new Set(ids.slice(0, 2))).toEqual(new Set([1, 2]));
			expect(ids.slice(2)).toEqual([1, 1]);
		}
	});

	it('is an empty walk for no ideas', () => {
		expect(walkOrder([])).toEqual([]);
		expect(createIdeaWalk([]).current()).toBeNull();
		expect(createIdeaWalk([]).next()).toBeNull();
	});
});

describe('createIdeaWalk', () => {
	it('starts on the walk’s first idea and steps through the rest', () => {
		const ideas = [idea('law', 'a'), idea('rumor', 'b'), idea('tone', 'c')];
		const walk = createIdeaWalk(ideas, seeded(7));
		const seen = [walk.current()!.key, walk.next()!.key, walk.next()!.key];
		expect(seen.sort()).toEqual(['a', 'b', 'c']);
	});

	it('starts over when the list is exhausted, without repeating across the seam', () => {
		const ideas = [idea('law', 'a'), idea('rumor', 'b'), idea('tone', 'c')];
		for (const seed of SEEDS) {
			const walk = createIdeaWalk(ideas, seeded(seed));
			let prev = walk.current()!.key;
			for (let step = 0; step < 30; step++) {
				const next = walk.next()!.key;
				expect(next).not.toBe(prev);
				prev = next;
			}
		}
	});

	it('stays on the only idea when there is just one', () => {
		const walk = createIdeaWalk([idea('law', 'only')], seeded(1));
		expect(walk.next()!.key).toBe('only');
	});
});
