import { describe, expect, it } from 'vitest';
import { createMuteWrites } from './muteWrites';

const UNTIL = '2099-01-01T00:00:00Z';

/** A request the test answers when it chooses. */
function held() {
	const asked: { resolve: (until: string | null) => void; reject: (e: Error) => void }[] = [];
	const pending: number[][] = [];
	const writes = createMuteWrites(
		() =>
			new Promise((resolve, reject) => {
				asked.push({ resolve: (muted_until) => resolve({ muted_until }), reject });
			}),
		(ids) => pending.push(ids),
	);
	return { writes, asked, pending };
}

const row = (game_id: number, until: string | null = null, exhausted = false) => ({
	game_id,
	reminder_muted_until: until,
	reminder_exhausted: exhausted,
});

describe('createMuteWrites', () => {
	it('sends nothing for a second tap while one is out, and takes the next once it is in', async () => {
		const { writes, asked, pending } = held();
		const first = writes.write(1, { days: 3 });
		expect(await writes.write(1, { days: 7 })).toBeNull();
		expect(asked).toHaveLength(1);
		expect(pending).toEqual([[1]]);

		asked[0].resolve(UNTIL);
		expect(await first).toEqual({ until: UNTIL });
		expect(pending).toEqual([[1], []]);
		void writes.write(1, { unmute: true });
		expect(asked).toHaveLength(2);
	});

	it('lets no restart out beside a mute for the same table, nor a mute beside a restart', async () => {
		const { writes, asked } = held();
		void writes.write(1, { restart: true });
		expect(await writes.write(1, { days: 3 })).toBeNull();
		expect(await writes.write(1, { restart: true })).toBeNull();
		void writes.write(2, { days: 3 });
		expect(await writes.write(2, { restart: true })).toBeNull();
		expect(asked).toHaveLength(2);
	});

	it('does not hold one table up for another', () => {
		const { writes, asked } = held();
		void writes.write(1, { days: 3 });
		void writes.write(2, { days: 3 });
		expect(asked).toHaveLength(2);
	});

	it('lets a tap through again after a failure, and keeps nothing of it', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const first = writes.write(1, { days: 3 });
		asked[0].reject(new Error('no'));
		await expect(first).rejects.toThrow('no');
		expect(writes.settle([row(1)], sent)).toEqual([row(1)]);
		void writes.write(1, { days: 3 });
		expect(asked).toHaveLength(2);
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
			expect(writes.settle([row(1, null, true), row(2)], sent)).toEqual([row(1, UNTIL), row(2)]);
		}
	});

	it('believes a read sent after the answer, which may be newer: a move ended the mute', async () => {
		const { writes, asked } = held();
		const tap = writes.write(1, { days: 3 });
		asked[0].resolve(UNTIL);
		await tap;
		const sent = writes.readSent();
		expect(writes.settle([row(1)], sent)).toEqual([row(1)]);
	});

	// A read goes out while the reminders are still ended, and lands after the restart.
	it('keeps the line from coming back over a restart', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.write(1, { restart: true });
		asked[0].resolve(null);
		await tap;
		expect(writes.settle([row(1, null, true)], sent)).toEqual([row(1)]);
	});

	it('applies the same to an Unmute', async () => {
		const { writes, asked } = held();
		const sent = writes.readSent();
		const tap = writes.write(1, { unmute: true });
		asked[0].resolve(null);
		await tap;
		expect(writes.settle([row(1, UNTIL)], sent)).toEqual([row(1)]);
	});
});
