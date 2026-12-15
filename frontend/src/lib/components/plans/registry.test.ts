import { describe, expect, it } from 'vitest';
import { loadPanel, loadedPanel } from './registry';

describe('loadPanel', () => {
	// A panel mounted after its chunk is in hand must draw in its first frame (LazyPlanPanel starts from this),
	// where `load()` alone answers a task later and the frame between showed "Loading…".
	it('remembers the panel once it has loaded, and not before', async () => {
		expect(loadedPanel('make_war')).toBeUndefined();
		const panel = await loadPanel('make_war');
		expect(loadedPanel('make_war')).toBe(panel);
		expect(loadedPanel('seek_answers'), 'only the one asked for').toBeUndefined();
	});
});
