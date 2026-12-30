import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import PushHelp from './PushHelp.svelte';
import {
	ANDROID_CHROME,
	installed,
	IPHONE_FIREFOX,
	IPHONE_SAFARI_26,
	MAC_CHROME,
	ANDROID_SAMSUNG,
} from '#lib/notifications/userAgentFixture.js';
import type { Device } from '#lib/notifications/push.js';

/*
 * The steps and notices for a browser no button can turn on (the Profile and the lobby's row).
 * Which lines each browser gets is lib/notifications/push.test.ts's; this is how they are drawn.
 */

type Need = 'ios-needs-install' | 'denied' | 'unsupported';

/** Draws it in a browser that reports `device`, as the component reads it. */
function draw(device: Device, need: Need, lead = true) {
	vi.stubGlobal('navigator', {
		userAgent: device.ua,
		maxTouchPoints: device.touchPoints,
		...(device.brave ? { brave: {} } : {}),
	});
	vi.stubGlobal('window', { matchMedia: () => ({ matches: device.standalone }) });
	const body = render(PushHelp, { props: { need, lead } }).body.replace(/<!--[\s\S]*?-->/g, '');
	const words = body
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return { body, words };
}

afterEach(() => vi.unstubAllGlobals());

describe('PushHelp', () => {
	it('draws the steps as a real ordered list, each name in gold and each icon decoration', () => {
		const { body, words } = draw(IPHONE_SAFARI_26, 'ios-needs-install');
		expect(words).toMatch(/^Add to your Home Screen to get notifications: Page menu, in the address bar /);
		expect(body.match(/<ol/g)).toHaveLength(1);
		expect(body.match(/<li/g)).toHaveLength(6);
		expect(body).toMatch(/<strong[^>]*>\s*Share\s*<\/strong>/);
		expect(body.match(/class="step-icon[^"]*" aria-hidden="true"/g)).toHaveLength(6);
		// The last two lines have no icon, and keep the column.
		expect(body.match(/<svg/g)).toHaveLength(4);
		expect(words).toContain('No “Add to Home Screen”? Open this page in the Safari app.');
		expect(body).not.toContain('<button');
	});

	it("leaves the lead out where the screen has said why, as the lobby's row does", () => {
		const { words } = draw(IPHONE_SAFARI_26, 'ios-needs-install', false);
		expect(words).not.toContain('to get notifications');
		expect(words).toMatch(/^Page menu, in the address bar/);
	});

	it('gives another iPhone browser a button to copy the address', () => {
		const { body, words } = draw(IPHONE_FIREFOX, 'ios-needs-install');
		expect(words).toContain('Open this page in Safari. No need to log in there.');
		expect(body).toMatch(/<button[^>]*class="action-btn secondary not-a-move[^"]*"[^>]*>Copy link<\/button>/);
		expect(body).toContain('aria-live="polite"');
	});

	it('says blocked as a warning notice, above the list', () => {
		const { body, words } = draw(ANDROID_CHROME, 'denied');
		expect(body).toMatch(/<p class="notice[^"]*" data-tone="warning"/);
		expect(words).toMatch(/^Notifications are blocked\. To allow them: Site information, left of the web address/);
		expect(body.indexOf('data-tone="warning"')).toBeLessThan(body.indexOf('<ol'));
		expect(body).not.toContain('<button');
		expect(words).not.toMatch(/reload/i);
	});

	it("a browser that can't: the notice, the browsers that can, and the copy button, with no list", () => {
		const { body, words } = draw(MAC_CHROME, 'unsupported');
		expect(words).toBe(
			"This browser can't show notifications. Open this page in Chrome, Edge, Firefox or Safari Copy link",
		);
		expect(body).not.toContain('<ol');
		expect(body).toContain('>Copy link</button>');
	});

	// The short name reads as informal in a sentence (owner, 2026-12-26); a step may quote the label.
	it('says "Uneasy" only in a name to look for', () => {
		const every: [Device, Need][] = [
			[installed(ANDROID_CHROME), 'denied'],
			[installed(IPHONE_SAFARI_26), 'denied'],
			[ANDROID_SAMSUNG, 'denied'],
			[IPHONE_FIREFOX, 'ios-needs-install'],
			[MAC_CHROME, 'unsupported'],
		];
		for (const [device, need] of every) {
			const { body } = draw(device, need);
			expect(body.replace(/<strong[^>]*>[\s\S]*?<\/strong>/g, ''), need).not.toMatch(/uneasy/i);
		}
		expect(draw(installed(ANDROID_CHROME), 'denied').body).toMatch(/<strong[^>]*>\s*Uneasy\s*<\/strong>/);
	});
});
