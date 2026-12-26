import { describe, expect, it } from 'vitest';
import { createMuteWrites } from './muteWrites';

const UNTIL = '2099-01-01T00:00:00Z';
const EVERY = '2099-02-02T00:00:00Z';

/** Requests the test answers when it chooses. */
function held() {
	const asked: { resolve: (until: string | null) => void; reject: (e: Error) => void }[] = [];
	const pending: boolean[] = [];
	const send = () =>
		new Promise<{ muted_until: string | null }>((resolve, reject) => {
			asked.push({ resolve: (muted_until) => resolve({ muted_until }), reject });
		});
	const writes = createMuteWrites(send, send, (out) => pending.push(out));
	return { writes, asked, pending };
}

const row = (game_id: number, until: string | null = null, exhausted = false) => ({
	game_id,
	reminder_muted_until: until,
	reminder_exhausted: exhausted,
});

/** A read of the profile's tables, as `settle` takes it. */
const read = (tables: ReturnType<typeof row>[], muted_until: string | null = null) => ({ tables, muted_until });

describe('createMuteWrites', () => {
	it('sends nothing for a second tap while one is out, and takes the next once it is in', async () => {
		const { writes, asked, pending } = held();
		const first = writes.write(1, { days: 3 });
		expect(await writes.write(1, { days: 7 })).toBeNull();
		expect(asked).toHaveLength(1);
		expect(pending).toEqual([true]);

		asked[0].resolve(UNTIL);
		expect(await first).toEqual({ until: UNTIL });
		expect(pending).toEqual([true, false]);
		void writes.write(1, { unmute: true });
		expect(asked).toHaveLength(2);
	});

	// One flag for the page: every pair of writes touches the same reminders.
	it('starts no other write while one is out, for any table or for every table', async () => {
		const one = held();
		void one.writes.write(1, { restart: true });
		expect(await one.writes.write(1, { days: 3 })).toBeNull();
		expect(await one.writes.write(2, { days: 3 })).toBeNull();
		expect(await one.writes.writeEvery({ days: 3 })).toBeNull();
		expect(one.asked).toHaveLength(1);

		const every = held();
		void every.writes.writeEvery({ days: 3 });
		expect(await every.writes.writeEvery({ unmute: true })).toBeNull();
		expect(await every.writes.write(1, { restart: true })).toBeNull();
		expect(every.asked).toHaveLength(1);
	});

	it('lets a tap through again after a failure, and keeps nothing of it', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const first = writes.write(1, { days: 3 });
		asked[0].reject(new Error('no'));
		await expect(first).rejects.toThrow('no');
		const second = writes.writeEvery({ days: 3 });
		asked[1].reject(new Error('no again'));
		await expect(second).rejects.toThrow('no again');
		expect(writes.settle(read([row(1)]), sent)).toEqual(read([row(1)]));
	});

	// A read of the tables goes out, the player mutes, and the read lands with the
	// table as it was: the bell must not flip back.
	it('keeps an answer over a read sent before it came', async () => {
		for (const readBeforeTap of [true, false]) {
			const { writes, asked } = held();
			const early = readBeforeTap ? writes.readSent() : null;
			const tap = writes.write(1, { days: 3 });
			const sent = early ?? writes.readSent();
			asked[0].resolve(UNTIL);
			await tap;
			expect(writes.settle(read([row(1, null, true), row(2)]), sent)).toEqual(read([row(1, UNTIL), row(2)]));
		}
	});

	it('believes a read sent after the answer, which may be newer: a move ended the mute', async () => {
		const { writes, asked } = held();
		const tap = writes.write(1, { days: 3 });
		asked[0].resolve(UNTIL);
		await tap;
		const every = writes.writeEvery({ days: 3 });
		asked[1].resolve(EVERY);
		await every;
		const sent = writes.readSent();
		expect(writes.settle(read([row(1)]), sent)).toEqual(read([row(1)]));
	});

	// A read goes out while the reminders are still ended, and lands after the restart.
	it('keeps the line from coming back over a restart', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.write(1, { restart: true });
		asked[0].resolve(null);
		await tap;
		expect(writes.settle(read([row(1, null, true)]), sent)).toEqual(read([row(1)]));
	});

	it('applies the same to an Unmute', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.write(1, { unmute: true });
		asked[0].resolve(null);
		await tap;
		expect(writes.settle(read([row(1, UNTIL)]), sent)).toEqual(read([row(1)]));
	});

	it("lays a mute on every table over an older read, leaving each table's own", async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.writeEvery({ days: 3 });
		asked[0].resolve(EVERY);
		await tap;
		expect(writes.settle(read([row(1, UNTIL), row(2, null, true)]), sent)).toEqual(
			read([row(1, UNTIL), row(2)], EVERY),
		);
	});

	it('lays an Unmute of every table over an older read that still has it', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.writeEvery({ unmute: true });
		asked[0].resolve(null);
		await tap;
		expect(writes.settle(read([row(1, UNTIL)], EVERY), sent)).toEqual(read([row(1, UNTIL)]));
	});
});
