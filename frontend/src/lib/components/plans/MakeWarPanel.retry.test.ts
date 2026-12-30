import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The panel's one retry of a failed read is a timer (lib/sync/retryOnce). It must go with the panel: a timer left
// running reads a war nobody is looking at and answers into a panel that is gone. A server render never
// destroys a component and the unit suite has no DOM to mount one in, so this reads the source, which
// matches the spellings below only: the e2e spec "a failed re-read keeps the war and the pick on screen,
// and asks again" is what shows the retry itself.
describe('MakeWarPanel’s retry', () => {
	const src = readFileSync(join(__dirname, 'MakeWarPanel.svelte'), 'utf8');

	it('is made once, and stopped when the panel is destroyed', () => {
		expect(src.match(/\bretryOnce\(/g), 'one retry per panel').toHaveLength(1);
		expect(src).toMatch(/onDestroy\(\s*(\(\)\s*=>\s*)?retry\.destroy(\(\))?\s*\)/);
	});
});
