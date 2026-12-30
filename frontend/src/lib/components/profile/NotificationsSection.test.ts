import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compoundOnly, styleOf, winning } from '../shared/cssTestKit';
import NotificationsSection from './NotificationsSection.svelte';
import EveryMutedLine from './EveryMutedLine.svelte';
import type { PushState } from '#lib/notifications/push.js';
import type { InstallRowState } from '#lib/notifications/install.js';

/*
 * What the section says in each state (DECISIONS, "Quieter reminders" and "Notification
 * help"): what can be done next, the two rows, the mute's button, and the button at the foot
 * that turns this device off.
 * Rendered through svelte/server like TableRow.test.ts.
 */

const UNTIL = '2099-06-15T12:00:00Z';
const source = readFileSync(join(__dirname, 'NotificationsSection.svelte'), 'utf8');

type State = {
	pushState?: PushState | null;
	serverCanPush?: boolean;
	mutedUntil?: string | null;
	deviceBusy?: boolean;
	nothingChanged?: boolean;
	install?: Partial<InstallRowState>;
};

function draw(state: State = {}) {
	const nothing = () => {};
	const { install, ...rest } = state;
	const body = render(NotificationsSection, {
		props: {
			pushState: 'on',
			serverCanPush: true,
			mutedUntil: null,
			deviceBusy: false,
			onMute: nothing,
			onTurnOn: nothing,
			onTurnOff: nothing,
			onInstall: () => Promise.resolve(false),
			install: { place: null, disabled: false, android: null, ...install },
			...rest,
		},
	}).body;
	const words = body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	const buttons = [...body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => ({
		word: inner.replace(/<!--[\s\S]*?-->/g, '').trim(),
		look: ['primary', 'secondary', 'quiet'].find((look) => new RegExp(`class="[^"]*\\b${look}\\b`).test(attrs)),
		disabled: /(?<!aria-)\bdisabled\b|aria-disabled="true"/.test(attrs),
	}));
	// The bell's outline, as BellGlyph draws it, struck or not.
	const bells = body.split('M18 8a6 6 0 0 0-12 0').length - 1;
	return { body, words, buttons, bells, struck: body.includes('strike-under') };
}

describe('the Notifications section', () => {
	it('says what each row is, under it, with a line under each row', () => {
		const { words, body } = draw();
		expect(words).toMatch(
			/Reminders: On Mute When a table is waiting on you\. Usually after an hour, then less often over a week, never between 11pm and 8am\. Pings: On When someone @mentions you in chat\./,
		);
		expect(body.match(/class="notify-row\b/g)).toHaveLength(2);
		const rules = compoundOnly(styleOf(source));
		for (const pseudos of [['first-child'], ['last-child']]) {
			const row = { classes: ['notify-row'], pseudos };
			expect(winning(rules, 'border-bottom', row), pseudos[0]).toBe('1px solid var(--color-border)');
		}
	});

	it('claims nothing until this browser has been read: both rows, no state, bell or button', () => {
		for (const state of [{}, { mutedUntil: UNTIL }, { serverCanPush: false }]) {
			const { words, buttons, bells, body } = draw({ ...state, pushState: null });
			const label = JSON.stringify(state);
			expect(words, label).toMatch(/Reminders When a table .* Pings When someone/);
			expect(words, label).not.toMatch(/\b(On|Off|Muted|configured)\b/);
			expect(bells, label).toBe(0);
			expect(buttons, label).toEqual([]);
			expect(body, label).toContain('notify-next-space');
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

	it('on: nothing stands above the rows', () => {
		expect(draw().body).not.toContain('notify-next');
		expect(draw({ pushState: 'off' }).words).toMatch(/^Off on this device Turn both on Reminders: Off/);
	});

	it('draws the @ before Pings, as the bell stands before Reminders', () => {
		const { body } = draw();
		expect(body.split('M16 12v1.5').length - 1).toBe(1);
		expect(body.indexOf('M16 12v1.5')).toBeLessThan(body.indexOf('Pings:'));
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
		expect(buttons).toEqual([{ word: 'Turn both on', look: 'primary', disabled: false }]);
		expect(struck).toBe(true);
	});

	it('says so when the last tap left the device off', () => {
		expect(draw({ pushState: 'off', nothingChanged: true }).words).toContain('Nothing changed. You can try again.');
		expect(draw({ pushState: 'off' }).words).not.toContain('Nothing changed');
	});

	it('a device that is off offers no Mute or Change while every table is muted', () => {
		const { words, buttons } = draw({ pushState: 'off', mutedUntil: UNTIL });
		expect(words).toContain('Reminders: Off');
		expect(buttons.map((b) => b.word)).toEqual(['Turn both on']);
	});

	it('puts what can be done above the rows where no button can turn this browser on', () => {
		const cases: [State, string][] = [
			[{ pushState: 'unsupported' }, "This browser can't show notifications."],
			[{ pushState: 'ios-needs-install' }, 'Add to your Home Screen to get notifications:'],
			[{ pushState: 'denied' }, 'Notifications are blocked. To allow them:'],
			[{ serverCanPush: false }, "Push isn't configured on this server yet."],
			// The browser's own limits come first: nothing the server does would change them.
			[{ pushState: 'unsupported', serverCanPush: false }, "This browser can't show notifications."],
			[{ pushState: 'ios-needs-install', serverCanPush: false }, 'Add to your Home Screen'],
		];
		for (const [state, reason] of cases) {
			const { words, buttons } = draw({ ...state, mutedUntil: UNTIL });
			expect(words.indexOf(reason), reason).toBeGreaterThanOrEqual(0);
			expect(words.indexOf(reason), reason).toBeLessThan(words.indexOf('Reminders:'));
			expect(words, reason).toContain('Reminders: Off');
			expect(words, reason).toContain('Pings: Off');
			// Copy link, where the page has to be opened elsewhere; never a way to turn on or off.
			expect(
				buttons.map((b) => b.word).filter((w) => w !== 'Copy link'),
				reason,
			).toEqual([]);
		}
	});

	it('switches the device button off while its change is out', () => {
		for (const pushState of ['on', 'off'] as const) {
			const { buttons } = draw({ pushState, deviceBusy: true });
			expect(buttons.at(-1)).toMatchObject({ word: '…', disabled: true });
		}
	});
});

describe('"Play on the app" in the section', () => {
	const INSTALL = { word: 'Install', look: 'secondary', disabled: false };

	it('stands under "Turn both on", which stays the main button', () => {
		const { words, buttons } = draw({ pushState: 'off', install: { place: 'row' } });
		expect(words).toMatch(/^Off on this device Turn both on Play on the app Better notification controls Install /);
		expect(buttons).toEqual([{ word: 'Turn both on', look: 'primary', disabled: false }, INSTALL]);
	});

	it('stands alone at the top once this device is on', () => {
		const { words, body, buttons } = draw({ install: { place: 'row' } });
		expect(words).toMatch(/^Play on the app Better notification controls Install Reminders: On/);
		expect(body.indexOf('notify-next')).toBeLessThan(body.indexOf('notify-rows'));
		expect(buttons[0]).toEqual(INSTALL);
	});

	it('leads a blocked screen as the main button, the steps after it as the other way', () => {
		const { words, buttons } = draw({ pushState: 'denied', install: { place: 'blocked' } });
		expect(words).toMatch(
			/^Notifications are blocked\. Play on the app Turn on notifications there instead\. Install Or allow them in this browser: /,
		);
		expect(words).not.toContain('To allow them');
		expect(buttons).toEqual([{ word: 'Install', look: 'primary', disabled: false }]);
	});

	it('says where to turn them on once installed, in Install’s place', () => {
		const { words, buttons } = draw({ pushState: 'denied', install: { place: 'installed' } });
		expect(words).toMatch(
			/^Notifications are blocked\. Once it's installed, open the app and turn on notifications there\. Or allow them in this browser: /,
		);
		expect(buttons).toEqual([]);
	});

	it('stands under the sentence where the server can’t push', () => {
		const { words } = draw({ serverCanPush: false, install: { place: 'row' } });
		expect(words).toMatch(
			/^Push isn't configured on this server yet\. Play on the app Better notification controls Install /,
		);
	});

	it('greys the button where it takes no tap', () => {
		const { buttons } = draw({ pushState: 'off', install: { place: 'row', disabled: true } });
		expect(buttons.at(-1)).toEqual({ ...INSTALL, disabled: true });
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
