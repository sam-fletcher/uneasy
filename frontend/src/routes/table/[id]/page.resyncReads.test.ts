import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// `loadGameState` is a function inside the table page's loads (tableLoad.svelte.ts) whose endgame branch no unit
// test runs, so what the unit tests of the reads (ws-handlers.listReads.test.ts) cannot see is whether the
// endgame uses `readEndgame` at all. This reads the source for that one thing and nothing else: a scan of how the
// loads order their other reads missed faults written another way and failed on harmless edits, so the order of
// those is left to the e2e specs of the resync (step_handoff.spec.ts).
describe('loadGameState’s endgame reads', () => {
	it('go through readEndgame, which takes the record’s ticket as they go out', () => {
		const page = readFileSync(join(__dirname, 'tableLoad.svelte.ts'), 'utf8');
		const start = page.indexOf('async function loadGameState');
		const branch = page.slice(
			page.indexOf("data.game.phase === 'shake_up' || data.game.phase === 'ended'", start),
			page.indexOf('// Every loadGameState after the first', start),
		);
		expect(branch).toMatch(/await readEndgame\(\s*link\.ctx,/);
		// The two reads put back in its place would be a Promise.all of the roll and the record.
		expect(branch).not.toContain('Promise.all');
	});
});
