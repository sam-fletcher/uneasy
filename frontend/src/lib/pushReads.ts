// pushReads.ts — reading this device's push state for a screen that can also change it: the
// Profile's Notifications section and the lobby's row.
//
// Two rules, so both screens have them. A read sent before a change to the device is dropped when it
// answers, and none is sent while a change is out (the permission prompt blurs the page, and that
// read would see "granted" but not yet subscribed). And a read that fails, or has not answered in a
// few seconds (a service worker that never becomes ready), leaves what was last read; with nothing
// read yet that is "off", which offers the button, since a section that stayed blank would leave no
// way to try.
//
// Plain module so the orders are unit-tested: its inputs are the read and the change, never a view.

import { readPush } from './push';
import { READ_LIMIT_MS, type PushReading } from './pushDevices';

export { READ_LIMIT_MS };

export function createPushReads(
	screen: { current: () => PushReading | null; apply: (reading: PushReading) => void },
	readState: () => Promise<PushReading> = readPush,
) {
	// Changes to the device so far. A read sent before one of them is out of date when it answers.
	let changes = 0;
	let out = 0;

	// Not a reading of the browser, so nothing is reported on the strength of it.
	const giveUp = () => {
		if (screen.current() === null) screen.apply({ state: 'off', hash: null, unsaved: false });
	};

	return {
		read(): void {
			if (out > 0) return;
			const sent = changes;
			const answer = readState();
			const limit = setTimeout(giveUp, READ_LIMIT_MS);
			answer.then(
				(state) => {
					clearTimeout(limit);
					if (sent === changes) screen.apply(state);
				},
				() => {
					clearTimeout(limit);
					giveUp();
				},
			);
		},
		/** Runs a change to the device (turning it on or off). */
		async change(run: () => Promise<void>): Promise<void> {
			changes++;
			out++;
			try {
				await run();
			} finally {
				out--;
			}
		},
	};
}
