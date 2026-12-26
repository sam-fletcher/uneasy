import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compoundOnly, styleOf, winning } from '../shared/cssTestKit';
import NotificationsSection from './NotificationsSection.svelte';
import EveryMutedLine from './EveryMutedLine.svelte';
import type { PushState } from '#lib/push.js';

/*
 * What the section says in each state (DECISIONS, "Quieter reminders"): the two
 * rows, the mute's button, and the one button or explanation at the foot.
 * Rendered through svelte/server like TableRow.test.ts.
 */

const UNTIL = '2099-06-15T12:00:00Z';
const source = readFileSync(join(__dirname, 'NotificationsSection.svelte'), 'utf8');

type State = {
	pushState?: PushState | null;
	serverCanPush?: boolean;
	accountOn?: boolean;
	mutedUntil?: string | null;
	deviceBusy?: boolean;
};

function draw(state: State = {}) {
	const nothing = () => {};
	const body = render(NotificationsSection, {
		props: {
			pushState: 'on',
			serverCanPush: true,
			accountOn: true,
			mutedUntil: null,
			deviceBusy: false,
			onMute: nothing,
			onTurnOn: nothing,
			onTurnOff: nothing,
			...state,
		},
	}).body;
	const words = body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const buttons = [...body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => ({
		word: inner.replace(/<!--[\s\S]*?-->/g, '').trim(),
		look: attrs.match(/class="action-btn (\w+)/)?.[1],
		disabled: /\bdisabled\b/.test(attrs),
	}));
	// The bell's outline, as BellGlyph draws it, struck or not.
	const bells = body.split('M18 8a6 6 0 0 0-12 0').length - 1;
	return { body, words, buttons, bells, struck: body.includes('strike-under') };
}

describe('the Notifications section', () => {
	it('says what each row is, under it, with a line under each row', () => {
		const { words, body } = draw();
		expect(words).toMatch(
			/Reminders: On Mute When a table is waiting on you\. After an hour, then less often over a week, never between 11pm and 8am\. Pings: On When someone @mentions you in chat\./,
		);
		expect(body.match(/class="notify-row\b/g)).toHaveLength(2);
		const rules = compoundOnly(styleOf(source));
		for (const pseudos of [['first-child'], ['last-child']]) {
			const row = { classes: ['notify-row'], pseudos };
			expect(winning(rules, 'border-bottom', row), pseudos[0]).toBe('1px solid var(--color-border)');
		}
	});

	it('claims nothing until this browser has been read: both rows, no state, bell or button', () => {
		for (const state of [{}, { mutedUntil: UNTIL }, { serverCanPush: false }, { accountOn: false }]) {
			const { words, buttons, bells, body } = draw({ ...state, pushState: null });
			const label = JSON.stringify(state);
			expect(words, label).toMatch(/Reminders When a table .* Pings When someone/);
			expect(words, label).not.toMatch(/\b(On|Off|Muted|configured)\b/);
			expect(bells, label).toBe(0);
			expect(buttons, label).toEqual([]);
			expect(body, label).toContain('notify-foot-space');
		}
	});

	// The bell means reminders, so it stands before "Reminders" and nowhere else here.
	it('draws one bell, in every state', () => {
		const states: State[] = [{}, { mutedUntil: UNTIL }, { pushState: 'off' }, { pushState: 'denied' }];
		for (const state of states) {
			const { bells, body } = draw(state);
			expect(bells, JSON.stringify(state)).toBe(1);
			expect(body.indexOf('M18 8a6')).toBeLessThan(body.indexOf('Reminders'));
		}
	});

	it('on: both rows on, Mute, and the quiet button that turns this device off', () => {
		const { words, buttons, struck } = draw();
		expect(words).toContain('Reminders: On');
		expect(words).toContain('Pings: On');
		expect(buttons).toEqual([
			{ word: 'Mute', look: 'secondary', disabled: false },
			{ word: 'Turn off both on this device', look: 'quiet', disabled: false },
		]);
		expect(struck).toBe(false);
	});

	it('every table muted: the day it ends, with no weekday, Change, the bell struck, pings still on', () => {
		const { words, buttons, struck } = draw({ mutedUntil: UNTIL });
		expect(words).toContain('Reminders: Muted until 15 Jun');
		expect(words).toContain('Pings: On');
		expect(buttons.map((b) => b.word)).toEqual(['Change', 'Turn off both on this device']);
		expect(struck).toBe(true);
	});

	it('off on this device: both rows off, no Mute, and the main button', () => {
		const { words, buttons, struck } = draw({ pushState: 'off' });
		expect(words).toContain('Reminders: Off');
		expect(words).toContain('Pings: Off');
		expect(buttons).toEqual([{ word: 'Turn both on for this device', look: 'primary', disabled: false }]);
		expect(struck).toBe(true);
	});

	it('a device that is off offers no Mute or Change while every table is muted', () => {
		const { words, buttons } = draw({ pushState: 'off', mutedUntil: UNTIL });
		expect(words).toContain('Reminders: Off');
		expect(buttons.map((b) => b.word)).toEqual(['Turn both on for this device']);
	});

	it('reads as off for an account that is switched off, though the browser is still subscribed', () => {
		const { words, buttons } = draw({ pushState: 'on', accountOn: false });
		expect(words).toContain('Reminders: Off');
		expect(words).toContain('Pings: Off');
		expect(buttons.map((b) => b.word)).toEqual(['Turn both on for this device']);
	});

	it('puts the reason in place of the foot button where this browser cannot be turned on', () => {
		const cases: [State, string][] = [
			[{ pushState: 'unsupported' }, "aren't supported in this browser"],
			[{ pushState: 'ios-needs-install' }, 'Add Uneasy to your Home Screen'],
			[{ pushState: 'denied' }, 'Blocked by your browser'],
			[{ serverCanPush: false }, "Push isn't configured on this server yet."],
			// The browser's own limits come first: nothing the server does would change them.
			[{ pushState: 'unsupported', serverCanPush: false }, "aren't supported in this browser"],
			[{ pushState: 'ios-needs-install', serverCanPush: false }, 'Add Uneasy to your Home Screen'],
		];
		for (const [state, reason] of cases) {
			const { words, buttons } = draw({ ...state, mutedUntil: UNTIL });
			expect(words, reason).toContain(reason);
			expect(words, reason).toContain('Reminders: Off');
			expect(words, reason).toContain('Pings: Off');
			expect(buttons, reason).toEqual([]);
		}
	});

	it('switches the foot button off while its change is out', () => {
		for (const pushState of ['on', 'off'] as const) {
			const { buttons } = draw({ pushState, deviceBusy: true });
			expect(buttons.at(-1)).toMatchObject({ word: '…', disabled: true });
		}
	});
});

describe('the line above "Your tables"', () => {
	const line = (pending: boolean) =>
		render(EveryMutedLine, { props: { until: UNTIL, pending, onUnmute: () => {} } }).body;

	it('says when the mute ends and that pings still get through, with Unmute off while a write is out', () => {
		expect(line(false)).toContain('Reminders muted until 15 Jun');
		expect(line(false)).toContain('Pings still reach you');
		expect(line(false)).toContain('strike-under');
		expect(line(false)).toMatch(/<button[^>]*class="action-btn secondary[^"]*"[^>]*>Unmute<\/button>/);
		expect(line(false)).not.toMatch(/<button[^>]*\bdisabled\b/);
		expect(line(true)).toMatch(/<button[^>]*\bdisabled\b/);
	});
});
