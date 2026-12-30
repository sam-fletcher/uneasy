import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The screen's one retry of a failed read is a timer (lib/sync/refresher, lib/sync/retryOnce). It must go with the
// screen: a timer left running reads a Shake-Up nobody is looking at. A server render never destroys a
// component and the unit suite has no DOM to mount one in, so this reads the source, which matches the
// spellings below only. What the retry does (its budget, the newest read) is lib/sync/refresher.test.ts, and the
// listeners are the specs in shake_up_reconnect.spec.ts.
describe('ShakeUpView’s retry', () => {
	const src = readFileSync(join(__dirname, 'ShakeUpView.svelte'), 'utf8');

	it('is made once, and stopped when the screen is destroyed', () => {
		expect(src.match(/\brefresher\(/g), 'one refresher per screen').toHaveLength(1);
		expect(src).toMatch(/onDestroy\(\s*(\(\)\s*=>\s*)?reads\.destroy(\(\))?\s*\)/);
	});
});
