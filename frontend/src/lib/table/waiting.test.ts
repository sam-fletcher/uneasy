import { describe, expect, it } from 'vitest';
import { createWaiting } from './waiting.svelte.js';

function make(players: unknown[], phase = 'main_event', me = 2) {
	return createWaiting({
		game: () => ({ phase }) as never,
		players: () => players as never,
		viewerID: () => me,
		activity: () => [],
		setActivity: () => {},
	});
}
const two = [{ id: 1, is_facilitator: true }, { id: 2 }];

describe('who the table is waiting on', () => {
	it('marks everyone for an everyone wait, and no one for a label', () => {
		const waiting = make(two);
		waiting.on = { waitees: [{ kind: 'everyone' }] };
		expect([...waiting.playerIDs]).toEqual([1, 2]);
		expect(waiting.yourMove).toBe(true);
		waiting.on = { waitees: [{ kind: 'label', text: 'x' }] };
		expect([...waiting.playerIDs]).toEqual([]);
		expect(waiting.yourMove).toBe(false);
	});

	it('keeps naming who it named while the clocks are held', () => {
		const waiting = make(two);
		waiting.on = { waitees: [{ kind: 'player', playerID: 2 }] };
		const release = waiting.holdClocks();
		waiting.on = { waitees: [{ kind: 'player', playerID: 1 }] };
		expect([...waiting.shown]).toEqual([2]);
		expect(waiting.yourMove).toBe(true);
		release();
		expect([...waiting.shown]).toEqual([1]);
		expect(waiting.yourMove).toBe(false);
	});
});
