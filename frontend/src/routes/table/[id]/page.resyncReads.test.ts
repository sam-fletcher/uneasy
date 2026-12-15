import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// `loadGameState` is a function of the table page, which the unit suite has no DOM to mount, so what
// the unit tests of the reads (ws-handlers.listReads.test.ts) cannot see is whether the page USES them as
// they assume. This reads the source for the two things they rest on. It matches the spellings below only:
// the e2e specs of the resync (step_handoff.spec.ts) are what show the order on a real page.
const page = readFileSync(join(__dirname, '+page.svelte'), 'utf8');
const start = page.indexOf('async function loadGameState');
const end = page.indexOf('// ── Activity heartbeat');
const load = page.slice(start, end);

describe('loadGameState’s reads', () => {
	it('found the function', () => {
		expect(start).toBeGreaterThan(0);
		expect(end).toBeGreaterThan(start);
	});

	it('the endgame’s roll and record go through readEndgame, which takes the record’s ticket as they go out', () => {
		const branch = load.slice(
			load.indexOf("data.game.phase === 'shake_up' || data.game.phase === 'ended'"),
			load.indexOf('// Every loadGameState after the first'),
		);
		expect(branch).toMatch(/await readEndgame\(\s*wsCtx,/);
		// The two reads put back in its place would be a Promise.all of the roll and the record, assigned by hand.
		expect(branch).not.toContain('Promise.all');
		expect(branch).not.toMatch(/recordRows\s*=/);
	});

	it('each list read takes its ticket before the round of reads that brings its answer goes out', () => {
		const rounds: number[] = [];
		for (let at = load.indexOf('await Promise.all('); at !== -1; at = load.indexOf('await Promise.all(', at + 1)) {
			rounds.push(at);
		}
		// The first round (the game, the assets, the secrets), then the Main Event's (record, plans, tokens, ...).
		expect(rounds.length).toBeGreaterThanOrEqual(2);
		// The ticket is the call itself, kept to land the answer with: not a function that takes one later.
		const before = (list: string) => load.search(new RegExp(`const land\\w+ = startListRead\\(wsCtx, '${list}'\\);`));
		const at = (list: string) => {
			const i = before(list);
			expect(i, `${list} takes a ticket`).toBeGreaterThan(-1);
			return i;
		};
		expect(at('assets')).toBeLessThan(rounds[0]);
		expect(at('secrets')).toBeLessThan(rounds[0]);
		for (const list of ['recordRows', 'planTokens', 'bankedDice']) {
			expect(at(list), `${list} before the Main Event's reads`).toBeLessThan(rounds[1]);
			expect(at(list), `${list} after the first round has landed`).toBeGreaterThan(rounds[0]);
		}
	});
});
