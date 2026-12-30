// lib/notifications/push.ts — web push permission/subscription orchestration
// (adr/NOTIFICATIONS_PLAN.md Session 4). Wraps the browser Push API +
// service worker registration + the POST/DELETE /api/push-subscriptions
// round trip, and picks the steps each browser needs (below). What this
// browser's reading means beside the server's list is lib/notifications/pushDevices.ts.

import { createPushSubscription, createPushTest, deletePushSubscription } from '#lib/api/index.js';
import type { Account, PushTestAnswer } from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import { pushDevices, READ_LIMIT_MS, type PushReading } from './pushDevices';
import type { Renewal } from './pushTest';

export type PushState = 'unsupported' | 'ios-needs-install' | 'denied' | 'off' | 'on';

// Base64url (RFC 4648 §5, no padding) → Uint8Array, for the applicationServerKey
// PushManager.subscribe expects. The server hands us webpush-go's
// GenerateVAPIDKeys output verbatim (already base64url), so this is the only
// conversion needed.
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
	const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
	const raw = atob(base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return bytes;
}

// An iPad reports as a Mac; unlike a real one, it has touch points.
export function isIOSUserAgent(ua: string, touchPoints: number): boolean {
	return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

export function isIOSDevice(): boolean {
	if (typeof navigator === 'undefined') return false;
	return isIOSUserAgent(navigator.userAgent, navigator.maxTouchPoints);
}

export function isStandalonePWA(): boolean {
	if (typeof window === 'undefined') return false;
	return (
		window.matchMedia?.('(display-mode: standalone)').matches === true ||
		(navigator as { standalone?: boolean }).standalone === true
	);
}

export function isPushApiSupported(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		'serviceWorker' in navigator &&
		typeof window !== 'undefined' &&
		'PushManager' in window &&
		'Notification' in window
	);
}

// Pure decision table, kept separate from the feature-detection above so it's
// unit-testable without a real browser.
export function derivePushState(input: {
	isIOS: boolean;
	isStandalone: boolean;
	apiSupported: boolean;
	permission: NotificationPermission;
	subscribed: boolean;
}): PushState {
	// iOS Safari only exposes the Push API to installed home-screen apps —
	// check this before generic feature detection so an un-installed iOS
	// visitor gets "install me" rather than a flat "unsupported".
	if (input.isIOS && !input.isStandalone) return 'ios-needs-install';
	if (!input.apiSupported) return 'unsupported';
	if (input.permission === 'denied') return 'denied';
	if (input.subscribed && input.permission === 'granted') return 'on';
	return 'off';
}

/** What can be told about this browser before its subscription has been read: an iPhone without the
 *  app on its Home Screen, and a browser with no push at all. Null means read it. */
export function pushStateAtOnce(): PushState | null {
	if (typeof window === 'undefined') return null;
	const state = derivePushState({
		isIOS: isIOSDevice(),
		isStandalone: isStandalonePWA(),
		apiSupported: isPushApiSupported(),
		permission: 'default',
		subscribed: false,
	});
	return state === 'off' ? null : state;
}

/** The same as a reading, for a screen to start from. */
export function pushReadingAtOnce(): PushReading | null {
	const state = pushStateAtOnce();
	return state === null ? null : { state, hash: null, unsaved: false };
}

// ── The steps ────────────────────────────────────────────────────────────────
// What a player has to do in their own browser or phone, one tap a line (owner, 2026-12-26,
// DECISIONS "Notification help"). Which list is told by these four facts, in pure functions so
// each case is unit-tested by user agent.
//
// Beside each case is where its words come from, for whoever finds a step out of date. "Second
// hand", "not checked" and "unconfirmed" mean what they say: change those freely on a real report.
// `docs/work/next/notification-help-on-real-devices.md` is the pass on real devices still to do.

export type Device = {
	ua: string;
	touchPoints: number;
	/** Opened from the Home Screen or as an installed app, so there is no address bar. */
	standalone: boolean;
	/** Brave says it is Chrome in its user agent, and only `navigator.brave` tells them apart. */
	brave: boolean;
};

export function readDevice(): Device {
	const nav = typeof navigator === 'undefined' ? undefined : navigator;
	return {
		ua: nav?.userAgent ?? '',
		touchPoints: nav?.maxTouchPoints ?? 0,
		standalone: isStandalonePWA(),
		brave: nav !== undefined && 'brave' in nav,
	};
}

/** The button a line's icon draws, as the player sees it (shared/StepGlyph.svelte). */
export type StepIcon =
	| 'menu'
	| 'share'
	| 'chevron'
	| 'plus'
	| 'sliders'
	| 'permissions'
	| 'bell'
	| 'gear'
	| 'toggle'
	| 'lock'
	| 'cross'
	| 'dots'
	| 'install'
	| 'moon';

export type Step = {
	/** None where nobody has confirmed what the button looks like. */
	icon?: StepIcon;
	/** Each name to look for is between asterisks, and drawn deep gold. */
	words: string;
	/** For a line that is only an icon and a place: the button's name, said by a screen reader. */
	name?: string;
	/** A second line, smaller: what to find there (the bulleted list only). */
	under?: string;
};

export type Steps = {
	steps: Step[];
	/** A line under the list, for when the steps don't match what the player sees. */
	footnote?: string;
};

/** The words of a step, split at the asterisks: the odd pieces are the names. */
export function stepWords(words: string): { text: string; name: boolean }[] {
	return words
		.split('*')
		.map((text, i) => ({ text, name: i % 2 === 1 }))
		.filter((piece) => piece.text !== '');
}

// Safari's own user agent ends "(KHTML, like Gecko) Version/x [Mobile/y] Safari/z". Another browser
// on the same engine puts its own name in (CriOS, EdgiOS) or after it (Ddg), and a page inside
// another app usually lacks "Safari/". The iOS number is frozen, so Version/ is what says which.
const SAFARI = /\(KHTML, like Gecko\) Version\/(\d+)[\d.]*(?: Mobile\/\w+)? Safari\/[\d.]+$/;

const SHARE: Step = { icon: 'share', words: '*Share*' };
const VIEW_MORE: Step = { icon: 'chevron', words: '*View More*' };
const ADD_TO_HOME: Step = { icon: 'plus', words: '*Add to Home Screen*' };
const HOME_ENDING: Step[] = [{ words: '*Add*, at the top' }, { words: 'Open it from there and log in' }];
const NO_ADD_TO_HOME = 'No “Add to Home Screen”? Open this page in the Safari app.';

/** iPhone and iPad, not installed. `copyLink`: the page must be opened in another browser. */
export function installSteps(device: Device): Steps & { copyLink: boolean } {
	const iPad = !/iPhone|iPod/.test(device.ua);
	const safari = device.brave ? null : SAFARI.exec(device.ua);
	// The Safari 26 list, which a player sent over from another browser gets too. Seen in the
	// iOS 27.2 simulator; https://support.apple.com/en-us/guide/iphone/iphea86e5236/ios
	const newIPhone: Step[] = [
		{ icon: 'menu', words: 'in the address bar', name: 'Page menu' },
		SHARE,
		VIEW_MORE,
		ADD_TO_HOME,
	];
	// https://support.apple.com/en-us/guide/ipad/ipad8f1f7a29/ipados
	const iPadList: Step[] = [SHARE, VIEW_MORE, ADD_TO_HOME];
	const chrome = !device.brave && /CriOS\//.test(device.ua);

	if (chrome) {
		// https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DiOS
		return {
			steps: [{ icon: 'share', words: '*Share*, right of the web address' }, ADD_TO_HOME, ...HOME_ENDING],
			footnote: NO_ADD_TO_HOME,
			copyLink: false,
		};
	}
	if (safari) {
		// Before iOS 26: https://support.apple.com/en-us/guide/iphone/iph42ab2f3a7/18.0/ios/18.0
		const older: Step[] = [SHARE, { words: 'Scroll down' }, ADD_TO_HOME];
		const list = iPad ? iPadList : Number(safari[1]) >= 26 ? newIPhone : older;
		return { steps: [...list, ...HOME_ENDING], footnote: NO_ADD_TO_HOME, copyLink: false };
	}
	// Any other browser: over to Safari, then its own steps, sourced above.
	const toSafari: Step = { words: 'Open this page in *Safari*. No need to log in there.' };
	return { steps: [toSafari, ...(iPad ? iPadList : newIPhone), ...HOME_ENDING], copyLink: true };
}

/** Installing by Android Chrome's own menu, for a tap on "Install" while Chrome isn't offering to
 *  (shared/InstallRow.svelte). Words and icons as seen on the owner's phone, 2026-12-26. */
export const MENU_INSTALL_STEPS: Step[] = [
	{ icon: 'dots', words: 'by the web address', name: 'Menu' },
	{ icon: 'install', words: '*Install and create shortcut*' },
	{ words: '*Install*' },
];

/** Chrome on Android, as far as it can be told: another browser built on Chromium that hides its
 *  name gets Chrome's words (DECISIONS "Notification help"). */
export function isAndroidChrome({ ua, brave }: Device): boolean {
	return /Android/.test(ua) && /Chrome\//.test(ua) && !/EdgA|SamsungBrowser|OPR/.test(ua) && !brave;
}

const BELL_ALLOW: Step = { icon: 'bell', words: '*Notifications*: *Allow*' };
const ADDRESS_BAR = 'left of the web address';
const SITE_INFORMATION = 'Site information';

/** The browser has notifications blocked, which no code of ours can clear: there is no API to reset
 *  a permission and no second prompt. No list ends with a reload, since the page notices the change
 *  by itself (`onPushPermissionChange`, and a re-read on return). */
export function blockedSteps(device: Device, androidVersion: number | null = null): Steps {
	const { ua, brave } = device;
	const android = /Android/.test(ua);
	const mac = /Macintosh|Mac OS X/.test(ua);

	// iOS only reaches here as a Home Screen app: one that isn't is 'ios-needs-install'.
	if (isIOSUserAgent(ua, device.touchPoints)) {
		// https://support.apple.com/en-us/guide/iphone/iph7c3d96bab/ios
		return {
			steps: [
				{ icon: 'gear', words: 'The *Settings* app' },
				{ icon: 'bell', words: '*Notifications*' },
				{ words: '*Uneasy*' },
				{ icon: 'toggle', words: '*Allow Notifications* on' },
			],
		};
	}

	// An installed app has no address bar, so it is told before the browser.
	if (device.standalone) {
		if (android) {
			// The owner's phone lists it there, 2026-12-26;
			// https://support.google.com/android/answer/9079661
			return {
				steps: [
					{ icon: 'gear', words: "Your phone's *Settings*" },
					{ icon: 'bell', words: '*Notifications*' },
					{ words: '*App notifications*' },
					{ icon: 'toggle', words: '*Uneasy* on' },
				],
				// Below Android 13 the installed app takes Chrome's block with it, and the phone's
				// settings can't lift it (DECISIONS "Notification help"). Unknown counts as below.
				footnote:
					androidVersion !== null && androidVersion >= 13
						? undefined
						: 'Still blocked? Open this page in Chrome and allow them there.',
			};
		}
		// On a Mac, an app that isn't Chrome's family is Safari's: told by what it lacks, since nobody
		// has read the user agent of an app added from Safari.
		if (mac && !/Chrome\//.test(ua)) {
			// https://support.apple.com/en-us/104996
			return {
				steps: [
					{ words: '*System Settings*' },
					{ icon: 'bell', words: '*Notifications*' },
					{ words: '*Uneasy*' },
					{ words: 'Allowed' },
				],
			};
		}
		if (/Chrome\//.test(ua) && !/Edg\/|OPR\//.test(ua) && !brave) {
			// As far as Settings: https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DDesktop
			// The last line is not checked.
			return {
				steps: [
					{ icon: 'dots', words: 'at the top right of the window', name: 'Menu' },
					{ words: '*App info*' },
					{ words: '*Settings*' },
					BELL_ALLOW,
				],
			};
		}
		// Edge and any other: general, unconfirmed by design.
		return {
			steps: [{ words: "The app's own menu, at the top of the window" }, { words: 'Its settings' }, BELL_ALLOW],
		};
	}

	if (android) {
		if (isAndroidChrome(device)) {
			// Chrome, as seen on the owner's phone, 2026-12-26. Google gives a longer way, ⋮ then Site
			// controls: https://support.google.com/chrome/answer/3220216?co=GENIE.Platform%3DAndroid
			return {
				steps: [
					{ icon: 'sliders', words: ADDRESS_BAR, name: SITE_INFORMATION },
					{ icon: 'permissions', words: '*Permissions*' },
					{ icon: 'bell', words: '*Notifications* on' },
				],
			};
		}
		// Other Android browsers: general, unconfirmed by design.
		return {
			steps: [{ words: "Your browser's menu or settings" }, { words: '*Permissions* or *Site settings*' }, BELL_ALLOW],
			footnote: "Can't find it? Open this page in Chrome.",
		};
	}

	if (/Firefox\//.test(ua)) {
		// Second hand: https://support.mozilla.org/en-US/kb/site-permissions-panel
		return {
			steps: [
				{ icon: 'sliders', words: ADDRESS_BAR, name: SITE_INFORMATION },
				{ icon: 'cross', words: 'beside *Send notifications*', name: 'Cross' },
			],
		};
	}
	if (brave || /Edg\//.test(ua)) {
		// Edge: https://support.microsoft.com/en-us/edge/manage-website-notifications-in-microsoft-edge
		// Brave: from its help page, second hand.
		return {
			steps: [
				{ icon: brave ? 'sliders' : 'lock', words: ADDRESS_BAR, name: SITE_INFORMATION },
				{ icon: 'gear', words: '*Site settings*' },
				BELL_ALLOW,
			],
		};
	}
	if (mac && SAFARI.test(ua)) {
		// Not checked on a Mac: https://support.apple.com/guide/safari/customize-website-notifications-sfri40734/mac
		return {
			steps: [
				{ words: '*Safari › Settings*, in the menu bar' },
				{ words: '*Websites › Notifications*' },
				{ words: 'This site: *Allow*' },
			],
		};
	}
	// Chrome, and anything unknown built on it:
	// https://support.google.com/chrome/answer/3220216?co=GENIE.Platform%3DDesktop
	return {
		steps: [
			{ icon: 'sliders', words: ADDRESS_BAR, name: SITE_INFORMATION },
			{ icon: 'toggle', words: '*Notifications* on' },
		],
	};
}

// ── The list under "No" ──────────────────────────────────────────────────────
// A test reached the browser and the player didn't see it: what on their phone or computer may be
// hiding it (DECISIONS "Notification help"). No order, so the list is bulleted.

export type CheckList = {
	/** What may be hiding it, in the sentence over the list. */
	thing: 'iPhone' | 'iPad' | 'phone' | 'computer';
	/** Empty for a computer whose settings we have no words for. */
	steps: Step[];
};

const bell = (words: string, under: string): Step => ({ icon: 'bell', words: `*${words}*`, under });
const moon = (words: string, under: string): Step => ({ icon: 'moon', words: `*${words}*`, under });

export function checkList(device: Device): CheckList {
	const { ua, standalone, touchPoints } = device;
	// First, since an iPad says it is a Mac. The row shows here only in the installed app.
	if (isIOSUserAgent(ua, touchPoints)) {
		return {
			thing: /iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad',
			steps: [
				// https://support.apple.com/en-us/guide/iphone/iph7c3d96bab/ios
				bell('Settings › Notifications › Uneasy', 'Allowed, with an alert ticked'),
				// https://support.apple.com/guide/iphone/iph21d43af5b/ios
				moon('Settings › Focus', 'If one is on, it lets Uneasy through'),
			],
		};
	}
	if (/Android/.test(ua)) {
		return {
			thing: 'phone',
			steps: [
				// https://support.google.com/android/answer/9079661
				bell('Settings › Notifications › App notifications', standalone ? 'Uneasy is on' : 'Your browser is on'),
				// https://support.google.com/android/answer/9069335
				moon('Do Not Disturb', 'Off'),
			],
		};
	}
	if (/Macintosh|Mac OS X/.test(ua)) {
		return {
			thing: 'computer',
			steps: [
				// https://support.apple.com/guide/mac-help/mh40583/mac
				bell('System Settings › Notifications', 'Your browser is allowed'),
				moon('Focus', 'Off'),
			],
		};
	}
	if (/Windows/.test(ua)) {
		return {
			thing: 'computer',
			steps: [bell('Settings › System › Notifications', 'Your browser is on'), moon('Do not disturb', 'Off')],
		};
	}
	return { thing: 'computer', steps: [] };
}

/** What the player is told when the browser fails to turn a device on: its own words are no use to
 *  them (Brave with its Google push setting off says `AbortError`). The server's are written for
 *  players, the offline one among them. */
export function turnOnError(e: unknown): string {
	return e instanceof ApiError ? e.message : "Couldn't turn notifications on. Try again, or use another browser.";
}

// Calls back whenever the notification permission changes — including from
// the browser's own settings UI, in another tab, while this page sits open.
// Without it a player who follows the recovery steps above comes back to a
// screen still insisting they're blocked. Returns an unsubscribe function.
//
// Safari doesn't accept 'notifications' in permissions.query (it rejects), so
// the failure path is silent and callers keep their other refresh triggers.
export function onPushPermissionChange(cb: () => void): () => void {
	if (typeof navigator === 'undefined' || !navigator.permissions?.query) return () => {};
	let status: PermissionStatus | null = null;
	let cancelled = false;
	navigator.permissions
		.query({ name: 'notifications' as PermissionName })
		.then((s) => {
			if (cancelled) return;
			status = s;
			s.addEventListener('change', cb);
		})
		.catch(() => {});
	return () => {
		cancelled = true;
		status?.removeEventListener('change', cb);
	};
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
	if (!isPushApiSupported()) return null;
	try {
		return await navigator.serviceWorker.register('/service-worker.js', { type: 'module' });
	} catch {
		return null;
	}
}

// The endpoint of a subscription whose save failed, and which the browser still holds. As far as this
// page knows nothing can be sent to it, so the page reads the device as off. A reload forgets it.
let unsaved: string | null = null;
// The server's list holding it says the save landed and only its answer was lost. It is then as any
// other: should the push service drop it later, "Turn both on" must give it up, not save it again.
pushDevices.subscribe(({ devices }) => {
	const endpoint = unsaved;
	if (endpoint === null || devices === null) return;
	void hashEndpoint(endpoint).then((hash) => {
		if (hash !== null && unsaved === endpoint && devices.includes(hash)) unsaved = null;
	});
});

async function getExistingSubscription(): Promise<PushSubscription | null> {
	if (!isPushApiSupported()) return null;
	const registration = await navigator.serviceWorker.ready.catch(() => null);
	if (!registration) return null;
	return registration.pushManager.getSubscription();
}

/** The SHA-256 of an endpoint's UTF-8 bytes in lowercase hex, as the server lists them. Null without
 *  `crypto.subtle`, which needs a secure context, as push does. */
export async function hashEndpoint(endpoint: string): Promise<string | null> {
	if (!globalThis.crypto?.subtle) return null;
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Reads this browser. Every read goes through pushDevices, which reports a lost subscription. */
export async function readPush(): Promise<PushReading> {
	const apiSupported = isPushApiSupported();
	const seen = apiSupported
		? await pushDevices.read(async () => {
				const registration = await navigator.serviceWorker.ready.catch(() => null);
				if (!registration) return null;
				const sub = await registration.pushManager.getSubscription();
				const hash = sub ? await hashEndpoint(sub.endpoint) : null;
				return { endpoint: sub?.endpoint ?? null, hash, permission: Notification.permission };
			})
		: null;
	const endpoint = seen?.endpoint ?? null;
	const state = derivePushState({
		isIOS: isIOSDevice(),
		isStandalone: isStandalonePWA(),
		apiSupported,
		permission: seen?.permission ?? (apiSupported ? Notification.permission : 'default'),
		subscribed: endpoint !== null,
	});
	return { state, hash: seen?.hash ?? null, unsaved: endpoint !== null && endpoint === unsaved };
}

// A change that failed is followed by one read outside it, so that a subscription it lost is
// reported now and not at the next return to the page.
async function changeDevice<T>(change: () => Promise<T>): Promise<T> {
	try {
		return await pushDevices.change(change);
	} catch (e) {
		void readPush().catch(() => {});
		throw e;
	}
}

function subscribe(registration: ServiceWorkerRegistration, vapidPublicKey: string): Promise<PushSubscription> {
	return registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
	});
}

/** Gives up `old` and makes a new subscription, at a new endpoint. The old one is remembered first,
 *  so that a later read DELETEs any row left for it. Null if the browser would not give it up, which
 *  changes nothing. A failed subscribe throws, and leaves the browser with none. */
async function subscribeAfresh(
	registration: ServiceWorkerRegistration,
	old: PushSubscription,
	vapidPublicKey: string,
): Promise<PushSubscription | null> {
	pushDevices.remember(old.endpoint);
	const gone = await old.unsubscribe().catch(() => false);
	return gone ? subscribe(registration, vapidPublicKey) : null;
}

/** `pushDevices.readAccount` within READ_LIMIT_MS, for use inside a change before a subscription is
 *  given up: past the limit it throws, and the change goes no further. The clock is read as well,
 *  since a phone that slept can hand over a late answer ahead of its timer. */
async function accountNow(): Promise<Account> {
	const deadline = Date.now() + READ_LIMIT_MS;
	const late = () => new Error('The account was too slow to answer.');
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(late()), READ_LIMIT_MS);
	});
	try {
		const account = await Promise.race([pushDevices.readAccount(), limit]);
		if (Date.now() >= deadline) throw late();
		return account;
	} finally {
		clearTimeout(timer);
	}
}

/** The account read afresh before `old` is given up, and what the browser holds once it has
 *  answered. `changed`: another tab replaced or dropped `old` meanwhile, so it must not be given up,
 *  since `unsubscribe` on it takes whatever the registration holds by then. */
async function readBeforeGivingUp(registration: ServiceWorkerRegistration, old: PushSubscription | null) {
	const account = await accountNow();
	const held = await registration.pushManager.getSubscription();
	return { account, held, changed: held?.endpoint !== old?.endpoint };
}

/** The subscription a turn-on saves, and whether it was made here. A held one is saved as it is,
 *  unless saving it again would read On with nothing arriving (`pushDevices.spent`). The list the
 *  page holds may be older than the subscription (turned on in the installed app or another tab),
 *  and giving up a working one can lose the device, so the server is asked again first. */
async function subscriptionToSave(
	registration: ServiceWorkerRegistration,
	vapidPublicKey: string,
): Promise<{ sub: PushSubscription; made: boolean }> {
	const make = async () => ({ sub: await subscribe(registration, vapidPublicKey), made: true });
	const existing = await registration.pushManager.getSubscription();
	if (!existing) return make();
	const asItIs = { sub: existing, made: false };
	const hash = await hashEndpoint(existing.endpoint);
	// One this page made, and has not seen on the server's list since, was not the server's to drop.
	if (existing.endpoint === unsaved || !pushDevices.spent(existing.endpoint, hash)) return asItIs;
	const { account, held, changed } = await readBeforeGivingUp(registration, existing);
	if (changed) return held ? { sub: held, made: false } : make();
	if (!pushDevices.spent(existing.endpoint, hash, account.push_devices ?? null)) return asItIs;
	const fresh = await subscribeAfresh(registration, existing, vapidPublicKey);
	return fresh ? { sub: fresh, made: true } : asItIs;
}

// Requests permission and subscribes. Must be called from a user gesture
// (a click handler) — browsers ignore or auto-deny permission requests that
// aren't. Returns the resulting reading either way.
export function enablePush(vapidPublicKey: string): Promise<PushReading> {
	return changeDevice(async () => {
		if (!isPushApiSupported() || !vapidPublicKey) return readPush();

		// Asking again once we're blocked cannot produce a prompt: the promise
		// resolves 'denied' immediately and Chrome pops its own "Notifications
		// blocked" bubble by the address bar, which reads to the player as the app
		// misbehaving. Bail out so the caller shows blockedSteps instead.
		if (Notification.permission === 'denied') return readPush();

		const permission = await Notification.requestPermission();
		if (permission !== 'granted') return readPush();

		const registration = await navigator.serviceWorker.ready;
		const { sub, made } = await subscriptionToSave(registration, vapidPublicKey);
		try {
			await pushDevices.write('save', sub.endpoint, () => createPushSubscription(sub.toJSON()));
		} catch (e) {
			// The browser and the server have to agree, or the device reads "On" with nowhere to send,
			// after a reload too. Only a subscription made here: the server may hold an older one.
			if (made) {
				const gone = await sub.unsubscribe().catch(() => false);
				if (!gone) unsaved = sub.endpoint;
			}
			throw e;
		}
		unsaved = null;
		return readPush();
	});
}

/** `readPush`, or null where the browser hasn't answered within READ_LIMIT_MS: `late` is then called
 *  once it does. For "Try again", which holds the section still until the browser has been read. */
export async function readPushSoon(late: () => void): Promise<PushReading | null> {
	const reading = readPush();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), READ_LIMIT_MS);
	});
	try {
		const first = await Promise.race([reading, limit]);
		if (first === null) void reading.then(late, () => {});
		return first;
	} finally {
		clearTimeout(timer);
	}
}

/** "Send a test", to this browser's device. With none held there is nothing to send to, which the
 *  row takes as it would the server not knowing it. */
export async function sendTest(testID: string): Promise<PushTestAnswer> {
	const sub = await getExistingSubscription();
	if (!sub) return 'unknown_device';
	return (await createPushTest(sub.endpoint, testID)).result;
}

/** How long "Try again" is given before the page stops waiting for it. */
export const SWAP_LIMIT_MS = 20_000;

/** "Try again": gives this browser's subscription up and saves a new one, to which the save sends the
 *  test. Losing a working device is the worst it could do, so:
 *  - nothing is given up until the account has just answered as `accountID`, with the same
 *    subscription still held, and within SWAP_LIMIT_MS;
 *  - a save that fails keeps the new subscription, marked unsaved, for "Turn both on" to save.
 *  Past the limit the change ends with an error. Work already past the unsubscribe runs on to the
 *  save, and `late` is called when it ends, for the screen to read the browser again. So it is where
 *  the browser is slow to be read afterwards, and `reading` is null. */
export async function renewPush(
	vapidPublicKey: string,
	accountID: number,
	testID: string,
	late: () => void,
): Promise<{ renewal: Renewal; reading: PushReading | null }> {
	let renewal!: Renewal;
	const reading = await changeDevice(async () => {
		const deadline = Date.now() + SWAP_LIMIT_MS;
		let gaveUp = false;
		// By the clock, since a phone that slept can run this ahead of the timer.
		const tooLate = () => Date.now() >= deadline;
		const work = swapSubscription(vapidPublicKey, accountID, testID, tooLate);
		void work
			.finally(() => {
				if (gaveUp) late();
			})
			.catch(() => {});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const limit = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				gaveUp = true;
				reject(new Error('Setting the device up took too long.'));
			}, SWAP_LIMIT_MS);
		});
		try {
			renewal = await Promise.race([work, limit]);
		} finally {
			clearTimeout(timer);
		}
		return readPushSoon(late);
	});
	return { renewal, reading };
}

async function swapSubscription(
	vapidPublicKey: string,
	accountID: number,
	testID: string,
	tooLate: () => boolean,
): Promise<Renewal> {
	// Asked for when the device was first turned on, and not again.
	if (!isPushApiSupported() || !vapidPublicKey || Notification.permission !== 'granted') return 'blocked';
	const registration = await navigator.serviceWorker.ready;
	const old = await registration.pushManager.getSubscription();
	const { account, changed } = await readBeforeGivingUp(registration, old);
	// Another tab signed in as someone else: a save would give them this browser.
	if (account.id !== accountID) throw new Error('Another account is signed in.');
	if (changed) return 'replaced';
	if (tooLate()) throw new Error('Too late to go on.');
	const sub = old
		? await subscribeAfresh(registration, old, vapidPublicKey)
		: await subscribe(registration, vapidPublicKey);
	if (!sub) throw new Error('The browser kept the old subscription.');
	// The server doesn't hold it yet, and may never: without its list it would read On.
	unsaved = sub.endpoint;
	let test: Renewal = 'sending';
	await pushDevices.write(
		'save',
		sub.endpoint,
		async () => {
			const answer = await createPushSubscription(sub.toJSON(), { old_endpoint: old?.endpoint, test_id: testID });
			test = answer.test ?? test;
			return answer;
		},
		old?.endpoint,
	);
	unsaved = null;
	return test;
}

export function disablePush(): Promise<PushReading> {
	return changeDevice(async () => {
		const sub = await getExistingSubscription();
		if (sub) {
			const endpoint = sub.endpoint;
			// Forgotten only once the DELETE has succeeded; until then a later read sends it again.
			pushDevices.remember(endpoint);
			await sub.unsubscribe();
			await pushDevices.write('remove', endpoint, () => deletePushSubscription(endpoint));
		}
		return readPush();
	});
}
