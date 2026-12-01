import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PushBlockedHelp from './PushBlockedHelp.svelte';
import { declarations, styleOf } from './cssTestKit';

/*
 * The notifications-blocked help (profile and lobby). Ruled 2026-11-30
 * (R14-34-push-notice): its first line is a warning notice, the same as the
 * retinue's "No device set up for reminders", and the steps follow as a plain
 * ordered list. The orange rule down the list's left edge was neither a
 * notice nor a list, so it goes.
 */

const LEAD = 'Your browser has notifications blocked for this site.';
const source = readFileSync(join(__dirname, 'PushBlockedHelp.svelte'), 'utf8');
const html = render(PushBlockedHelp, { props: { lead: LEAD } }).body;

describe('PushBlockedHelp', () => {
	it('opens with the lead-in as a warning notice (mark and orange text)', () => {
		expect(html).toMatch(/<p[^>]*class="[^"]*\bnotice\b[^"]*"[^>]*data-tone="warning"/);
		expect(html).toContain(LEAD);
	});

	it('follows the notice with the steps as an ordered list', () => {
		const noticeAt = html.indexOf('data-tone="warning"');
		const listAt = html.indexOf('<ol');
		expect(listAt).toBeGreaterThan(noticeAt);
		expect(noticeAt).toBeGreaterThan(-1);
	});

	it('has no rule down the left of the list', () => {
		const borders = declarations(styleOf(source)).filter((d) => d.prop === 'border-left');
		expect(borders).toEqual([]);
	});
});
