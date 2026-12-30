import { describe, it, expect } from 'vitest';
import {
	blockedSteps,
	checkList,
	MENU_INSTALL_STEPS,
	derivePushState,
	installSteps,
	isIOSUserAgent,
	stepWords,
	turnOnError,
	urlBase64ToUint8Array,
	type Device,
	type Steps,
} from './push';
import { ApiError } from '#lib/api/client.js';
import {
	braveOf,
	installed,
	IPHONE_SAFARI_26,
	IPHONE_SAFARI_18,
	IPHONE_CHROME,
	IPAD_SAFARI,
	IPHONE_FIREFOX,
	IPHONE_EDGE,
	IPHONE_DUCKDUCKGO,
	IPHONE_IN_APP,
	IPAD_FIREFOX,
	ANDROID_CHROME,
	ANDROID_SAMSUNG,
	ANDROID_EDGE,
	ANDROID_OPERA,
	ANDROID_FIREFOX,
	MAC_CHROME,
	WINDOWS_EDGE,
	WINDOWS_FIREFOX,
	MAC_SAFARI,
	MAC_BARE_WEBKIT,
} from './userAgentFixture';

describe('derivePushState', () => {
	const base = {
		isIOS: false,
		isStandalone: false,
		apiSupported: true,
		permission: 'default' as NotificationPermission,
		subscribed: false,
	};

	it('tells an iPad, which says it is a Mac, by its touch points', () => {
		expect(isIOSUserAgent(IPAD_SAFARI.ua, IPAD_SAFARI.touchPoints)).toBe(true);
		expect(isIOSUserAgent(MAC_SAFARI.ua, MAC_SAFARI.touchPoints)).toBe(false);
		expect(isIOSUserAgent(IPHONE_CHROME.ua, 0)).toBe(true);
		expect(isIOSUserAgent(ANDROID_CHROME.ua, 5)).toBe(false);
	});

	it('flags un-installed iOS before any feature detection', () => {
		expect(derivePushState({ ...base, isIOS: true, isStandalone: false, apiSupported: false })).toBe(
			'ios-needs-install',
		);
	});

	it('treats an installed iOS PWA like any other supported browser', () => {
		expect(derivePushState({ ...base, isIOS: true, isStandalone: true, subscribed: true, permission: 'granted' })).toBe(
			'on',
		);
	});

	it('reports unsupported when the Push API is missing', () => {
		expect(derivePushState({ ...base, apiSupported: false })).toBe('unsupported');
	});

	it('reports denied once the user has refused the browser prompt', () => {
		expect(derivePushState({ ...base, permission: 'denied' })).toBe('denied');
	});

	it('is only "on" once both granted and actually subscribed', () => {
		expect(derivePushState({ ...base, permission: 'granted', subscribed: false })).toBe('off');
		expect(derivePushState({ ...base, permission: 'granted', subscribed: true })).toBe('on');
	});

	it('defaults to off when nothing has happened yet', () => {
		expect(derivePushState(base)).toBe('off');
	});
});

/** A list as the item's table writes it: icon in brackets, a hidden name in parentheses. */
const lines = ({ steps }: Steps) =>
	steps.map((s) => [s.icon && `[${s.icon}]`, s.name && `(${s.name})`, s.words].filter(Boolean).join(' '));

const MENU = '[menu] (Page menu) in the address bar';
const SHARE = '[share] *Share*';
const MORE = '[chevron] *View More*';
const ADD = '[plus] *Add to Home Screen*';
const ENDING = ['*Add*, at the top', 'Open it from there and log in'];
const TO_SAFARI = 'Open this page in *Safari*. No need to log in there.';
const NO_ADD = 'No “Add to Home Screen”? Open this page in the Safari app.';

describe('the steps to put the app on an iPhone or iPad', () => {
	const cases: [string, Device, string[], 'footnote' | 'copy'][] = [
		['iPhone Safari 26', IPHONE_SAFARI_26, [MENU, SHARE, MORE, ADD], 'footnote'],
		['iPhone Safari before 26', IPHONE_SAFARI_18, [SHARE, 'Scroll down', ADD], 'footnote'],
		['iPhone Chrome', IPHONE_CHROME, ['[share] *Share*, right of the web address', ADD], 'footnote'],
		['iPad Safari', IPAD_SAFARI, [SHARE, MORE, ADD], 'footnote'],
		['iPhone Firefox', IPHONE_FIREFOX, [TO_SAFARI, MENU, SHARE, MORE, ADD], 'copy'],
		['iPhone Edge, which also says Version/', IPHONE_EDGE, [TO_SAFARI, MENU, SHARE, MORE, ADD], 'copy'],
		['a browser that adds its name after Safari', IPHONE_DUCKDUCKGO, [TO_SAFARI, MENU, SHARE, MORE, ADD], 'copy'],
		['a page inside another app', IPHONE_IN_APP, [TO_SAFARI, MENU, SHARE, MORE, ADD], 'copy'],
		[
			'Brave on an iPhone, which looks like Safari',
			braveOf(IPHONE_SAFARI_26),
			[TO_SAFARI, MENU, SHARE, MORE, ADD],
			'copy',
		],
		['another browser on an iPad', IPAD_FIREFOX, [TO_SAFARI, SHARE, MORE, ADD], 'copy'],
	];

	it.each(cases)('%s', (_, device, before, after) => {
		const help = installSteps(device);
		expect(lines(help)).toEqual([...before, ...ENDING]);
		expect(help.footnote).toBe(after === 'footnote' ? NO_ADD : undefined);
		expect(help.copyLink).toBe(after === 'copy');
	});
});

const BAR = 'left of the web address';
const BELL = '[bell] *Notifications*: *Allow*';

describe('the steps to allow notifications that are blocked', () => {
	const chromeAndroid = [
		`[sliders] (Site information) ${BAR}`,
		'[permissions] *Permissions*',
		'[bell] *Notifications* on',
	];
	const otherAndroid = ["Your browser's menu or settings", '*Permissions* or *Site settings*', BELL];
	const androidApp = [
		"[gear] Your phone's *Settings*",
		'[bell] *Notifications*',
		'*App notifications*',
		'[toggle] *Uneasy* on',
	];
	const chromeComputer = [`[sliders] (Site information) ${BAR}`, '[toggle] *Notifications* on'];
	const otherApp = ["The app's own menu, at the top of the window", 'Its settings', BELL];

	const cases: [string, Device, string[]][] = [
		['Android Chrome', ANDROID_CHROME, chromeAndroid],
		['Samsung Internet', ANDROID_SAMSUNG, otherAndroid],
		['Edge on Android', ANDROID_EDGE, otherAndroid],
		['Opera on Android', ANDROID_OPERA, otherAndroid],
		['Firefox on Android', ANDROID_FIREFOX, otherAndroid],
		['Brave on Android', braveOf(ANDROID_CHROME), otherAndroid],
		['the installed app on Android', installed(ANDROID_CHROME), androidApp],
		['the installed app on Android, from another browser', installed(ANDROID_SAMSUNG), androidApp],
		[
			'the installed app on an iPhone',
			installed(IPHONE_SAFARI_26),
			['[gear] The *Settings* app', '[bell] *Notifications*', '*Uneasy*', '[toggle] *Allow Notifications* on'],
		],
		['Chrome on a computer', MAC_CHROME, chromeComputer],
		['Edge on a computer', WINDOWS_EDGE, [`[lock] (Site information) ${BAR}`, '[gear] *Site settings*', BELL]],
		[
			'Brave on a computer',
			braveOf(MAC_CHROME),
			[`[sliders] (Site information) ${BAR}`, '[gear] *Site settings*', BELL],
		],
		[
			'Firefox on a computer',
			WINDOWS_FIREFOX,
			[`[sliders] (Site information) ${BAR}`, '[cross] (Cross) beside *Send notifications*'],
		],
		[
			'the installed app from Chrome',
			installed(MAC_CHROME),
			['[dots] (Menu) at the top right of the window', '*App info*', '*Settings*', BELL],
		],
		['the installed app from Edge', installed(WINDOWS_EDGE), otherApp],
		['the installed app from Brave', installed(braveOf(MAC_CHROME)), otherApp],
		[
			'the app added from a Mac’s Safari',
			installed(MAC_SAFARI),
			['*System Settings*', '[bell] *Notifications*', '*Uneasy*', 'Allowed'],
		],
		[
			'the app added from Safari, if it names no browser at all',
			installed(MAC_BARE_WEBKIT),
			['*System Settings*', '[bell] *Notifications*', '*Uneasy*', 'Allowed'],
		],
		[
			'Safari on a Mac',
			MAC_SAFARI,
			['*Safari › Settings*, in the menu bar', '*Websites › Notifications*', 'This site: *Allow*'],
		],
		['a browser nobody knows', { ...MAC_CHROME, ua: 'SomeFutureBrowser/1.0' }, chromeComputer],
	];

	const IN_CHROME = 'Still blocked? Open this page in Chrome and allow them there.';

	it.each(cases)('%s', (_, device, expected) => {
		const help = blockedSteps(device);
		expect(lines(help)).toEqual(expected);
		expect(help.footnote).toBe(
			expected === otherAndroid
				? "Can't find it? Open this page in Chrome."
				: expected === androidApp
					? IN_CHROME
					: undefined,
		);
	});

	it('sends the installed Android app’s player on to Chrome only where Android may be below 13', () => {
		const footnote = (version: number | null) => blockedSteps(installed(ANDROID_CHROME), version).footnote;
		expect([footnote(null), footnote(12)]).toEqual([IN_CHROME, IN_CHROME]);
		expect([footnote(13), footnote(16)]).toEqual([undefined, undefined]);
	});

	// The short name is there so a phone doesn't cut the full one off under its icon; in a sentence it
	// reads as informal (owner, 2026-12-26). A step may quote the label the phone shows.
	it('call the game "Uneasy" only inside a name to look for', () => {
		const every = [
			...[IPHONE_SAFARI_26, IPHONE_SAFARI_18, IPHONE_CHROME, IPAD_SAFARI, IPHONE_FIREFOX, IPAD_FIREFOX].map(
				installSteps,
			),
			...cases.map(([, device]) => blockedSteps(device)),
			{ steps: MENU_INSTALL_STEPS },
		];
		for (const { steps, footnote } of every) {
			for (const words of [...steps.map((s) => s.words), ...steps.map((s) => s.name ?? ''), footnote ?? '']) {
				const sentence = stepWords(words)
					.filter((piece) => !piece.name)
					.map((piece) => piece.text)
					.join('');
				expect(sentence, words).not.toMatch(/uneasy/i);
			}
		}
	});
});

describe('the list under "No"', () => {
	const read = (device: Device) => {
		const { thing, steps } = checkList(device);
		return { thing, lines: steps.map((s) => `${s.icon} ${s.words} ${s.under}`) };
	};
	const IPHONE_LINES = [
		'bell *Settings › Notifications › Uneasy* Allowed, with an alert ticked',
		'moon *Settings › Focus* If one is on, it lets Uneasy through',
	];
	const android = (first: string) => [
		`bell *Settings › Notifications › App notifications* ${first}`,
		'moon *Do Not Disturb* Off',
	];
	const windows = ['bell *Settings › System › Notifications* Your browser is on', 'moon *Do not disturb* Off'];

	it.each([
		['the app on an iPhone', installed(IPHONE_SAFARI_26), 'iPhone', IPHONE_LINES],
		['the app on an iPad, which says it is a Mac', installed(IPAD_SAFARI), 'iPad', IPHONE_LINES],
		['the app on Android', installed(ANDROID_CHROME), 'phone', android('Uneasy is on')],
		['Chrome on Android', ANDROID_CHROME, 'phone', android('Your browser is on')],
		['Firefox on Android', ANDROID_FIREFOX, 'phone', android('Your browser is on')],
		[
			'a Mac',
			MAC_CHROME,
			'computer',
			['bell *System Settings › Notifications* Your browser is allowed', 'moon *Focus* Off'],
		],
		['Windows', WINDOWS_EDGE, 'computer', windows],
		[
			'any other computer',
			{ ...MAC_CHROME, ua: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/143.0' },
			'computer',
			[],
		],
	])('is %s’s own', (_, device, thing, lines) => {
		expect(read(device)).toEqual({ thing, lines });
	});
});

describe('stepWords', () => {
	it('splits the names to look for out of a line', () => {
		expect(stepWords('*Add*, at the top')).toEqual([
			{ text: 'Add', name: true },
			{ text: ', at the top', name: false },
		]);
		expect(stepWords('Open it from there and log in')).toEqual([
			{ text: 'Open it from there and log in', name: false },
		]);
	});
});

describe('turnOnError', () => {
	it("says the server's own words, and our own for what the browser throws", () => {
		expect(turnOnError(new ApiError('Could not reach the server.', 0))).toBe('Could not reach the server.');
		for (const thrown of [new DOMException('push service not available', 'AbortError'), new TypeError('x'), 'x']) {
			expect(turnOnError(thrown)).toBe("Couldn't turn notifications on. Try again, or use another browser.");
		}
	});
});

describe('urlBase64ToUint8Array', () => {
	it('round-trips a padded base64url VAPID-shaped key', () => {
		// "hello" base64url-encoded without padding.
		const bytes = urlBase64ToUint8Array('aGVsbG8');
		expect(new TextDecoder().decode(bytes)).toBe('hello');
	});

	it('handles the URL-safe substitutions (- and _)', () => {
		// Bytes [0xff, 0xff, 0xbe] base64-encode to "//++vg=="-ish territory;
		// pick a value whose standard base64 contains + and / to exercise the swap.
		const original = new Uint8Array([0xfb, 0xff, 0xbf]);
		const std = btoa(String.fromCharCode(...original)); // "+/+/"-shaped
		const urlSafe = std.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		expect(urlBase64ToUint8Array(urlSafe)).toEqual(original);
	});
});
