import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstall, installPlace, installScreen, type InstallPrompt, type InstallView } from './install';
import { READ_LIMIT_MS } from './pushDevices';
import type { Device, PushState } from './push';
import {
	ANDROID_CHROME,
	ANDROID_FIREFOX,
	ANDROID_SAMSUNG,
	IPHONE_SAFARI_26,
	MAC_CHROME,
	braveOf,
	installed,
} from './userAgentFixture';

/*
 * "Play on the app": where it stands and what a tap does (DECISIONS "Notification help"). The
 * module's inputs are the browser's events and answers, so each order is one test.
 */

type Read = { platform: string }[];
const APP: Read = [{ platform: 'webapp' }];

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

/** A prompt whose answer the test gives. */
function offer(prompt: () => Promise<unknown> = () => Promise.resolve()) {
	const choice = deferred<unknown>();
	const event = { prompt: vi.fn(prompt), userChoice: choice.promise } as unknown as InstallPrompt;
	return {
		event,
		prompt: event.prompt as ReturnType<typeof vi.fn>,
		answer: () => choice.resolve({}),
		fail: () => choice.reject(new Error('gone')),
	};
}

/** A page in `device`, whose two reads answer at once with what is given unless the test holds them.
 *  A null version is one the browser leaves out. */
function page(device: Device = ANDROID_CHROME, { version = '13.0.0' as string | null, apps = [] as Read } = {}) {
	const held = { apps: apps as Read | Error };
	const platformVersion = vi.fn(() => Promise.resolve(version ?? undefined));
	const relatedApps = vi.fn(() =>
		held.apps instanceof Error ? Promise.reject(held.apps) : Promise.resolve(held.apps),
	);
	const install = createInstall({ device: () => device, platformVersion, relatedApps });
	let view!: InstallView;
	install.subscribe((now) => (view = now));
	const screen = (push: PushState = 'off', serverCanPush = true) => installScreen(push, serverCanPush, view);
	return {
		install,
		platformVersion,
		relatedApps,
		screen,
		view: () => view,
		place: (push: PushState = 'off', serverCanPush = true) => screen(push, serverCanPush).row.place,
		disabled: () => screen().row.disabled,
		/** What the next reads of the installed apps answer. */
		answer(next: Read | Error) {
			held.apps = next;
		},
		/** A drawing, and whatever its reads answer let in. */
		async draw() {
			install.draw();
			await vi.advanceTimersByTimeAsync(0);
		},
	};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe.each([
	{ name: 'Android 13', version: '13.0.0', blocked: 'blocked', blockedInstalled: 'installed' },
	{ name: 'Android 12', version: '12.0.0', blocked: null, blockedInstalled: null },
	{ name: 'an unknown version', version: null, blocked: null, blockedInstalled: null },
])('Android Chrome, $name', ({ version, blocked, blockedInstalled }) => {
	it('draws the row, offered or not, and leads a blocked screen only from Android 13', async () => {
		const p = page(ANDROID_CHROME, { version });
		await p.draw();
		expect(p.place('off')).toBe('row');
		expect(p.place('on')).toBe('row');
		expect(p.place('denied')).toBe(blocked);
		p.install.offered(offer().event);
		await p.draw();
		expect(p.place('off')).toBe('row');
		expect(p.place('denied')).toBe(blocked);
	});

	it('opens the menu steps with no offer, and Chrome’s prompt with one', async () => {
		const p = page(ANDROID_CHROME, { version });
		await p.draw();
		expect(await p.install.tap()).toBe(true);
		const first = offer();
		p.install.offered(first.event);
		const tapped = p.install.tap();
		expect(first.prompt).toHaveBeenCalledOnce();
		first.answer();
		expect(await tapped).toBe(false);
	});

	it('keeps the row after a dismissal, and the next tap opens the steps', async () => {
		const p = page(ANDROID_CHROME, { version });
		const first = offer();
		p.install.offered(first.event);
		await p.draw();
		const tapped = p.install.tap();
		first.answer();
		await tapped;
		await p.draw();
		expect(p.place()).toBe('row');
		expect(p.disabled()).toBe(false);
		expect(await p.install.tap()).toBe(true);
		expect(first.prompt).toHaveBeenCalledOnce();
	});

	it('goes once appinstalled fires, leaving the line on a blocked screen from Android 13', async () => {
		const p = page(ANDROID_CHROME, { version });
		await p.draw();
		p.install.installed();
		expect(p.place('off')).toBeNull();
		expect(p.place('denied')).toBe(blockedInstalled);
	});

	it('goes when the read names the app', async () => {
		const p = page(ANDROID_CHROME, { version, apps: APP });
		await p.draw();
		expect(p.place('off')).toBeNull();
		expect(p.place('denied')).toBe(blockedInstalled);
	});

	it('treats a read that fails as not installed', async () => {
		const p = page(ANDROID_CHROME, { version });
		p.answer(new Error('no'));
		await p.draw();
		expect(p.place('off')).toBe('row');
		expect(p.place('denied')).toBe(blocked);
	});
});

describe.each([
	{ name: 'a computer', device: MAC_CHROME },
	{ name: 'Samsung Internet', device: ANDROID_SAMSUNG },
	{ name: 'Brave on Android', device: braveOf(ANDROID_CHROME) },
	{ name: 'Firefox on Android', device: ANDROID_FIREFOX },
])('$name', ({ device }) => {
	it('draws the row only while offered, and asks nothing', async () => {
		const p = page(device, { apps: APP });
		await p.draw();
		expect(p.place()).toBeNull();
		p.install.offered(offer().event);
		await p.draw();
		expect(p.place('off')).toBe('row');
		expect(p.place('on')).toBe('row');
		expect(p.place('denied')).toBeNull();
		expect(p.relatedApps).not.toHaveBeenCalled();
		expect(p.platformVersion).not.toHaveBeenCalled();
	});

	it('shows a late offer at the next drawing, not before', async () => {
		const p = page(device);
		await p.draw();
		p.install.offered(offer().event);
		expect(p.place()).toBeNull();
		await p.draw();
		expect(p.place()).toBe('row');
	});

	it('greys the button after a dismissal, and drops the row at the next drawing', async () => {
		const p = page(device);
		const first = offer();
		p.install.offered(first.event);
		await p.draw();
		const tapped = p.install.tap();
		expect(p.disabled()).toBe(true);
		first.answer();
		expect(await tapped).toBe(false);
		expect(p.place()).toBe('row');
		expect(p.disabled()).toBe(true);
		await p.draw();
		expect(p.place()).toBeNull();
	});

	it('lets the newest offer after a dismissal be tapped, the row unmoved', async () => {
		const p = page(device);
		const first = offer();
		p.install.offered(first.event);
		await p.draw();
		const tapped = p.install.tap();
		// Chrome sends the next offer at once, before the first prompt has answered.
		const next = offer();
		p.install.offered(next.event);
		first.answer();
		await tapped;
		expect(p.disabled()).toBe(false);
		expect(p.place()).toBe('row');
		void p.install.tap();
		expect(next.prompt).toHaveBeenCalledOnce();
	});

	it('goes at once when installed', async () => {
		const p = page(device);
		p.install.offered(offer().event);
		await p.draw();
		p.install.installed();
		expect(p.place()).toBeNull();
	});

	it('takes no menu steps from a tap with nothing offered', async () => {
		const p = page(device);
		await p.draw();
		expect(await p.install.tap()).toBe(false);
	});
});

describe('where there is no Install at all', () => {
	it.each([
		{ name: 'an iPhone', device: IPHONE_SAFARI_26, push: 'ios-needs-install' as PushState },
		{ name: 'an installed iPhone app', device: installed(IPHONE_SAFARI_26), push: 'denied' as PushState },
		{ name: 'an installed computer app', device: installed(MAC_CHROME), push: 'off' as PushState },
		{ name: 'an installed Android app', device: installed(ANDROID_CHROME), push: 'denied' as PushState },
	])('$name', async ({ device, push }) => {
		const p = page(device);
		p.install.offered(offer().event);
		await p.draw();
		expect(p.place(push)).toBeNull();
		expect(p.relatedApps).not.toHaveBeenCalled();
	});

	it('asks an installed Android app its version, for its blocked steps', async () => {
		const p = page(installed(ANDROID_CHROME), { version: '14.0.0' });
		await p.draw();
		expect(p.screen('denied').row.android).toBe(14);
	});

	it('draws none in a browser with no push', async () => {
		const p = page();
		await p.draw();
		expect(p.place('unsupported')).toBeNull();
	});

	it('draws the row under a server with no push keys, blocked or not', async () => {
		const p = page();
		await p.draw();
		expect(p.place('denied', false)).toBe('row');
	});

	it('compares Android’s version as a number', async () => {
		const p = page(ANDROID_CHROME, { version: '9.0.0' });
		await p.draw();
		expect(p.place('denied')).toBeNull();
	});

	it('takes an empty version as unknown', async () => {
		const p = page(ANDROID_CHROME, { version: '' });
		await p.draw();
		expect(p.screen().row.android).toBeNull();
	});
});

describe('the orders', () => {
	it('takes one prompt from two taps', async () => {
		const p = page();
		const first = offer();
		p.install.offered(first.event);
		await p.draw();
		void p.install.tap();
		expect(await p.install.tap()).toBe(false);
		expect(first.prompt).toHaveBeenCalledOnce();
		expect(p.disabled()).toBe(true);
	});

	it.each([
		{ name: 'rejects', prompt: () => Promise.reject(new Error('InvalidStateError')) },
		{
			name: 'throws',
			prompt: () => {
				throw new Error('no gesture');
			},
		},
	])('opens the steps when the prompt $name on Android Chrome', async ({ prompt }) => {
		const p = page();
		p.install.offered(offer(prompt).event);
		await p.draw();
		expect(await p.install.tap()).toBe(true);
		expect(p.disabled()).toBe(false);
	});

	it('gives up on a prompt that never answers once the page is visible again', async () => {
		const p = page(MAC_CHROME);
		const lost = offer();
		p.install.offered(lost.event);
		await p.draw();
		const first = p.install.tap();
		p.install.returned();
		const next = offer();
		p.install.offered(next.event);
		expect(p.disabled()).toBe(false);
		void p.install.tap();
		lost.answer(); // settles late: the open one stays open
		expect(await first).toBe(false);
		expect(p.view().prompting).toBe(true);
	});

	it('opens no steps when a prompt given up on fails', async () => {
		const p = page();
		const lost = offer();
		p.install.offered(lost.event);
		await p.draw();
		const tapped = p.install.tap();
		p.install.returned();
		lost.fail();
		expect(await tapped).toBe(false);
	});

	it('takes the row away with the prompt open, and a later answer changes nothing', async () => {
		const p = page();
		const first = offer();
		p.install.offered(first.event);
		await p.draw();
		const tapped = p.install.tap();
		p.install.installed();
		expect(p.place()).toBeNull();
		expect(p.view().prompting).toBe(false);
		first.answer();
		expect(await tapped).toBe(false);
		expect(p.place()).toBeNull();
	});

	it('drops the offer held when the app is installed from the menu', async () => {
		const p = page();
		const old = offer();
		p.install.offered(old.event);
		await p.draw();
		p.install.installed();
		expect(p.view().holding).toBe(false);
		await p.install.tap();
		expect(old.prompt).not.toHaveBeenCalled();
	});

	it('counts no read sent before appinstalled as having seen the app', async () => {
		const p = page();
		await p.draw();
		const read = deferred<Read>();
		p.relatedApps.mockReturnValueOnce(read.promise);
		p.install.draw();
		p.install.installed();
		read.resolve(APP);
		await vi.advanceTimersByTimeAsync(0);
		await p.draw(); // the app is still being built: the read says no
		await p.draw();
		expect(p.place()).toBeNull();
	});

	it('stays installed while a read soon after appinstalled says no', async () => {
		const p = page();
		await p.draw();
		p.install.installed();
		await p.draw(); // the app is not on the phone yet
		await p.draw();
		expect(p.place()).toBeNull();
	});

	it('brings the row back after an uninstall, one drawing late', async () => {
		const p = page(ANDROID_CHROME, { apps: APP });
		await p.draw();
		p.answer([]);
		await p.draw(); // the return: drawn from what was held, and read for the next
		expect(p.place()).toBeNull();
		await p.draw();
		expect(p.place()).toBe('row');
	});

	it('believes a read over appinstalled once it has named the app', async () => {
		const p = page();
		await p.draw();
		p.install.installed();
		p.answer(APP);
		await p.draw();
		p.answer([]); // uninstalled
		await p.draw();
		await p.draw();
		expect(p.place()).toBe('row');
	});

	it('stays installed after a reinstall that no read has seen yet', async () => {
		const p = page(ANDROID_CHROME, { apps: APP });
		await p.draw();
		p.answer([]);
		await p.draw();
		p.install.installed();
		await p.draw();
		await p.draw();
		expect(p.place()).toBeNull();
	});

	it('takes an offer to mean not installed, over a read still out', async () => {
		const p = page(ANDROID_CHROME, { apps: APP });
		await p.draw(); // names the app
		const read = deferred<Read>();
		p.relatedApps.mockReturnValueOnce(read.promise);
		p.install.draw();
		p.install.offered(offer().event);
		read.resolve(APP);
		await vi.advanceTimersByTimeAsync(0);
		await p.draw();
		expect(p.place()).toBe('row');
	});

	it('keeps the newer of two reads that answer out of order', async () => {
		const p = page();
		await p.draw();
		const older = deferred<Read>();
		p.relatedApps.mockReturnValueOnce(older.promise);
		p.install.draw();
		p.answer(APP);
		await p.draw();
		older.resolve([]);
		await vi.advanceTimersByTimeAsync(0);
		await p.draw();
		expect(p.place()).toBeNull();
	});
});

describe('the wait', () => {
	/** A page whose two reads answer only when told. */
	function waiting() {
		const version = deferred<string>();
		const apps = deferred<Read>();
		const platformVersion = vi.fn(() => version.promise);
		const relatedApps = vi.fn(() => apps.promise);
		const install = createInstall({ device: () => ANDROID_CHROME, platformVersion, relatedApps });
		let view!: InstallView;
		install.subscribe((now) => (view = now));
		return { install, version, apps, platformVersion, relatedApps, view: () => view };
	}

	it('holds back the first drawing until both reads answer, bar what is told at once', async () => {
		const p = waiting();
		p.install.draw();
		expect(installScreen('off', true, p.view()).shown).toBeNull();
		expect(installScreen('unsupported', true, p.view()).shown).toBe('unsupported');
		expect(installScreen('ios-needs-install', true, p.view()).shown).toBe('ios-needs-install');
		p.version.resolve('13.0.0');
		await vi.advanceTimersByTimeAsync(0);
		expect(p.view().drawn).toBeNull();
		p.apps.resolve([]);
		await vi.advanceTimersByTimeAsync(0);
		expect(installScreen('off', true, p.view()).shown).toBe('off');
	});

	it('gives both reads the one time limit, and draws a later answer next time', async () => {
		const p = waiting();
		p.install.draw();
		await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
		expect(p.view().drawn).toMatchObject({ android: null, installed: false });
		p.version.resolve('13.0.0');
		p.apps.resolve(APP);
		await vi.advanceTimersByTimeAsync(0);
		expect(p.view().drawn).toMatchObject({ android: null, installed: false });
		p.install.draw();
		expect(p.view().drawn).toMatchObject({ android: 13, installed: true });
	});

	it('draws nothing twice while the first reads are out', async () => {
		const p = waiting();
		p.install.draw();
		p.install.draw();
		expect(p.view().drawn).toBeNull();
		expect(p.platformVersion).toHaveBeenCalledOnce();
		expect(p.relatedApps).toHaveBeenCalledOnce();
	});

	it('draws a return at once, without waiting for its read', async () => {
		const p = page();
		await p.draw();
		p.relatedApps.mockReturnValue(deferred<Read>().promise);
		p.install.offered(offer().event);
		p.install.draw();
		expect(p.view().drawn).toMatchObject({ offered: true });
	});

	it('asks the version once', async () => {
		const p = page();
		await p.draw();
		await p.draw();
		expect(p.platformVersion).toHaveBeenCalledOnce();
	});

	it('draws at once in a browser with neither call', () => {
		const install = createInstall({
			device: () => ANDROID_CHROME,
			platformVersion: () => null,
			relatedApps: () => null,
		});
		let view!: InstallView;
		install.subscribe((now) => (view = now));
		install.draw();
		expect(view.drawn).toMatchObject({ android: null, installed: false });
	});

	it('draws nowhere before the first drawing', () => {
		expect(installPlace('off', true, null)).toBeNull();
	});
});
