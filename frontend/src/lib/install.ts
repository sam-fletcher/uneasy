// install.ts — whether to offer installing the app, and the tap that does it: "Play on the app" on the
// Profile and in the lobby (DECISIONS "Notification help").
//
// The rules:
// 1. Chrome's offer (`beforeinstallprompt`) is held back, the newest replacing the last, and each is
//    used once, from a tap.
// 2. `appinstalled` says installed until a read has named the app; an offer says not installed.
// 3. A screen draws from a drawing, taken at its mount, the page becoming visible again and the
//    lobby's row opening. Between drawings only the player's own install changes it.
// 4. Only the first drawing waits for the reads, up to READ_LIMIT_MS; a later answer is drawn next.
//
// Whether it is installed matters only on Android Chrome. Elsewhere the row is shown while the
// browser offers. Plain module so the orders are unit-tested: its inputs are the events and the browser's
// answers.

import { isAndroidChrome, readDevice, type Device, type PushState } from './push';
import { READ_LIMIT_MS } from './pushDevices';

export type InstallPrompt = Event & {
	prompt(): Promise<unknown>;
	userChoice: Promise<unknown>;
};

/** `never`: inside the installed app. An iPhone outside it gets no row either (`installPlace`), since
 *  its push state says to install. */
type Platform = 'android-chrome' | 'other' | 'never';

function platformOf(device: Device): Platform {
	if (device.standalone) return 'never';
	return isAndroidChrome(device) ? 'android-chrome' : 'other';
}

export interface Drawing {
	platform: Platform;
	offered: boolean;
	installed: boolean;
	/** Android's major version, where it was asked for and given. */
	android: number | null;
}

export interface InstallView {
	/** Null until the first drawing's answers are in. */
	drawn: Drawing | null;
	/** The browser's prompt is open. */
	prompting: boolean;
	/** An offer is in hand now, whatever was drawn. */
	holding: boolean;
}

export interface InstallDeps {
	device: () => Device;
	/** Android's version as `userAgentData` gives it ("13.0.0"). Null where there is no way to ask. */
	platformVersion: () => Promise<string | undefined> | null;
	/** `getInstalledRelatedApps`, which names only our own manifest's apps. Null where missing. */
	relatedApps: () => Promise<{ platform: string }[]> | null;
}

/** "13.0.0" → 13. Empty or odd is unknown. Compared as a number: "9" sorts after "13" as text. */
function majorOf(version: string | undefined): number | null {
	const major = Number.parseInt(version ?? '', 10);
	return Number.isNaN(major) ? null : major;
}

export function createInstall(deps: InstallDeps) {
	let offer: InstallPrompt | null = null;
	/** `appinstalled` has fired, and no read has named the app since. */
	let sinceInstall = false;
	/** The last read to answer named the app. */
	let named = false;
	let android: number | null = null;
	let drawn: Drawing | null = null;
	let prompting = false;
	/** Which prompt is open, so that one given up on changes nothing when it settles. */
	let prompts = 0;
	/** The first drawing's reads are out. */
	let asking = false;
	// Installed reads, numbered so that an older answer doesn't replace a newer one.
	let sent = 0;
	let applied = 0;

	const subscribers = new Set<(view: InstallView) => void>();
	const view = (): InstallView => ({ drawn, prompting, holding: offer !== null });
	function publish() {
		const now = view();
		for (const run of subscribers) run(now);
	}

	function takeDrawing() {
		drawn = {
			platform: platformOf(deps.device()),
			offered: offer !== null,
			installed: sinceInstall || named,
			android,
		};
		publish();
	}

	function askVersion(): Promise<void> | null {
		const device = deps.device();
		// The installed app needs it too, for the line under its blocked steps.
		if (!/Android/.test(device.ua) || !(device.standalone || isAndroidChrome(device))) return null;
		return (
			deps.platformVersion()?.then(
				(version) => {
					android = majorOf(version);
				},
				() => {},
			) ?? null
		);
	}

	/** A read that fails leaves the last answer, and there is none at first: not installed. */
	function askInstalled(): Promise<void> | null {
		if (platformOf(deps.device()) !== 'android-chrome') return null;
		const asked = deps.relatedApps();
		if (!asked) return null;
		const number = ++sent;
		return asked.then(
			(apps) => {
				if (number < applied) return;
				applied = number;
				named = apps.some((app) => app.platform === 'webapp');
				if (named) sinceInstall = false;
			},
			() => {},
		);
	}

	return {
		/** The view, as a Svelte store. */
		subscribe(run: (view: InstallView) => void): () => void {
			subscribers.add(run);
			run(view());
			return () => subscribers.delete(run);
		},

		/** A screen mounts, the page is visible again, or the lobby's row opens. */
		draw() {
			if (asking) return;
			if (drawn) {
				takeDrawing();
				void askInstalled(); // for the next drawing
				return;
			}
			const asks = [askVersion(), askInstalled()].filter((ask) => ask !== null);
			if (asks.length === 0) {
				takeDrawing();
				return;
			}
			asking = true;
			const done = () => {
				if (!asking) return;
				asking = false;
				clearTimeout(limit);
				takeDrawing();
			};
			const limit = setTimeout(done, READ_LIMIT_MS);
			void Promise.all(asks).then(done);
		},

		/** `beforeinstallprompt`. */
		offered(event: InstallPrompt) {
			offer = event;
			sinceInstall = false;
			named = false;
			applied = ++sent; // a read already out is older than this
			publish();
		},

		/** `appinstalled`: by our prompt or by the browser's own menu. */
		installed() {
			// An offer held from before would never settle once the app is uninstalled again.
			offer = null;
			sinceInstall = true;
			// A read already out could name the app as it was before, and then the next "no", while the app
			// is still being built, would be believed.
			applied = ++sent;
			prompting = false;
			if (drawn) drawn = { ...drawn, installed: true, offered: false };
			publish();
		},

		/** The page is visible again: a prompt that never reported back is given up on. */
		returned() {
			if (!prompting) return;
			prompting = false;
			prompts++;
			publish();
		},

		/** From a tap only. Resolves true where the browser menu's steps should open instead: no offer
		 *  in hand, or a prompt that failed, on Android Chrome. */
		tap(): Promise<boolean> {
			if (prompting) return Promise.resolve(false);
			const byMenu = platformOf(deps.device()) === 'android-chrome';
			const event = offer;
			if (!event) return Promise.resolve(byMenu);
			offer = null;
			prompting = true;
			const mine = ++prompts;
			const settle = (): boolean => {
				if (mine !== prompts) return false;
				prompting = false;
				publish();
				return true;
			};
			let shown: Promise<unknown>;
			try {
				shown = event.prompt(); // within the tap, before anything is awaited
			} catch (e) {
				shown = Promise.reject(e);
			}
			publish();
			return shown
				.then(() => event.userChoice)
				.then(
					() => {
						settle();
						return false;
					},
					() => settle() && byMenu,
				);
		},
	};
}

/** Where "Play on the app" stands: the row, first on a blocked screen (`blocked`), the line that
 *  takes its place there once installed (`installed`), or nowhere. */
export type InstallPlace = 'row' | 'blocked' | 'installed' | null;

export function installPlace(push: PushState | null, serverCanPush: boolean, drawn: Drawing | null): InstallPlace {
	if (!drawn || drawn.platform === 'never') return null;
	// An iPhone's steps are the installing, and a browser with no push can't install either.
	if (push === null || push === 'unsupported' || push === 'ios-needs-install') return null;
	const blocked = push === 'denied' && serverCanPush;
	if (drawn.platform === 'other') return drawn.offered && !blocked ? 'row' : null;
	// From Android 13 the installed app's own setting goes ahead of Chrome's block.
	const thirteen = drawn.android !== null && drawn.android >= 13;
	if (blocked) return !thirteen ? null : drawn.installed ? 'installed' : 'blocked';
	return drawn.installed ? null : 'row';
}

export interface InstallRowState {
	place: InstallPlace;
	/** The button takes no tap: a prompt is open, or (off Android Chrome) no offer is in hand. */
	disabled: boolean;
	android: number | null;
}

/** What a screen draws. `shown` is its push state, held back until the first drawing is in, bar what
 *  is told at once. */
export function installScreen(
	push: PushState | null,
	serverCanPush: boolean,
	{ drawn, prompting, holding }: InstallView,
): { shown: PushState | null; row: InstallRowState } {
	const atOnce = push === 'unsupported' || push === 'ios-needs-install';
	const shown = drawn || atOnce ? push : null;
	return {
		shown,
		row: {
			place: installPlace(shown, serverCanPush, drawn),
			disabled: prompting || (drawn?.platform === 'other' && !holding),
			android: drawn?.android ?? null,
		},
	};
}

type AskingNavigator = Navigator & {
	userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }> };
	getInstalledRelatedApps?: () => Promise<{ platform: string }[]>;
};

export const install = createInstall({
	device: readDevice,
	platformVersion: () => {
		const data = (navigator as AskingNavigator).userAgentData;
		return data?.getHighEntropyValues?.(['platformVersion']).then((values) => values.platformVersion) ?? null;
	},
	relatedApps: () => (navigator as AskingNavigator).getInstalledRelatedApps?.() ?? null,
});

// Listened for as soon as this module loads (the root layout imports it), since the offer can come
// before any screen is drawn. One that came before even that is kept by app.html.
if (typeof window !== 'undefined') {
	window.addEventListener('beforeinstallprompt', (event) => {
		event.preventDefault(); // and Chrome's own banner stays away
		install.offered(event as InstallPrompt);
	});
	window.addEventListener('appinstalled', () => install.installed());
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') install.returned();
	});
	const early = (window as { earlyInstallOffer?: InstallPrompt }).earlyInstallOffer;
	if (early) install.offered(early);
}
