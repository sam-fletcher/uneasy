import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A notice live keeps its tone on its words. Inside a watcher's copy it keeps it too, muted with the rest
// of the step by the copy's one filter (2026-12-08): there is no rule of its own for it in app.css.

const notice = readFileSync(join(__dirname, 'Notice.svelte'), 'utf8');
describe('a notice live', () => {
	it('keeps its tone on its words: a warning is orange, and the words take no colour of their own', () => {
		expect(notice).toMatch(/\.notice\[data-tone='warning'\] \{\s*color: var\(--color-warning\);\s*\}/);
		expect(notice).not.toMatch(/\.notice-text\s*\{[^}]*color\s*:/);
	});

	it('the Explosive Finale notice on the preparation page is a live warning', () => {
		const planPanel = readFileSync(join(__dirname, '..', 'PlanPanel.svelte'), 'utf8');
		expect(planPanel).toMatch(/<Notice tone="warning" live>\s*<span class="finale-warning-head">/);
	});
});
