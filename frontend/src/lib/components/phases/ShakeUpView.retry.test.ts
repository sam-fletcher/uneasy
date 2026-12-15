import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The screen's one retry of a failed read is a timer (lib/retryOnce). It must go with the screen: a timer left
// running reads a Shake-Up nobody is looking at. A server render never destroys a component and the unit suite
// has no DOM to mount one in, so this reads the source, which matches the spellings below only: the e2e spec
// "a refresh that fails is asked again by itself…" (shake_up_reconnect.spec.ts) is what shows the retry itself.
describe('ShakeUpView’s retry', () => {
	const src = readFileSync(join(__dirname, 'ShakeUpView.svelte'), 'utf8');

	it('is made once, and stopped when the screen is destroyed', () => {
		expect(src.match(/\bretryOnce\(/g), 'one retry per screen').toHaveLength(1);
		expect(src).toMatch(/onDestroy\(\s*(\(\)\s*=>\s*)?retry\.destroy(\(\))?\s*\)/);
	});

	it('reads again on the page’s resync as well as on its own events', () => {
		expect(src).toMatch(/useWindowEvents\(\s*\[\s*\.\.\.SHAKE_UP_EVENTS,\s*TABLE_RESYNCED\s*\]/);
	});
});
