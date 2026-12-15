import { describe, it, expect } from 'vitest';
import type { Asset, BankedDie, PlanToken, Secret } from '#lib/api/index.js';
import { createListReads, createTableReads } from './listReads';

// Each test plays the order of sends, writes and landings by hand, so the order is pinned rather than
// hoped for (no timers, no network). A write is what the page does: a new list with the changed entry
// a new object.

interface Item {
	id: number;
	v: string;
}
const item = (id: number, v = 'old'): Item => ({ id, v });
const show = (list: readonly Item[] | null) => list?.map((e) => `${e.id}:${e.v}`);
const reads = () => createListReads<Item>((e) => e.id);
const change = (list: Item[], id: number, v: string) => list.map((e) => (e.id === id ? { ...e, v } : e));

describe('listReads', () => {
	it('applies an answer nothing overlapped, whole', () => {
		const r = reads();
		const screen = [item(1)];
		const t = r.send(screen);
		expect(show(r.land(t, [item(1), item(2, 'new')], screen))).toEqual(['1:old', '2:new']);
	});

	it('does not count a change made before the read went out', () => {
		const r = reads();
		const screen = change([item(1)], 1, 'newer');
		const t = r.send(screen);
		expect(show(r.land(t, [item(1, 'newer')], screen))).toEqual(['1:newer']);
	});

	it("keeps the screen's copy of an entry changed after the read went out", () => {
		const r = reads();
		let screen = [item(1), item(2)];
		const t = r.send(screen); // the server answers before the change ...
		screen = change(screen, 1, 'event'); // ... and the change arrives first
		expect(show(r.land(t, [item(1), item(2)], screen))).toEqual(['1:event', '2:old']);
	});

	it('takes every other entry from the answer: what nothing said comes only from the read', () => {
		const r = reads();
		let screen = [item(1), item(2)];
		const t = r.send(screen);
		screen = change(screen, 1, 'event');
		expect(show(r.land(t, [item(1), item(2, 'server'), item(3)], screen))).toEqual(['1:event', '2:server', '3:old']);
	});

	it('keeps an entry only the screen has, added after the read went out, however it came', () => {
		const r = reads();
		let screen = [item(1)];
		const t = r.send(screen);
		screen = [...screen, item(7), item(8)]; // an event's, and the page's own append
		expect(show(r.land(t, [item(1)], screen))).toEqual(['1:old', '7:old', '8:old']);
	});

	it('drops an entry the answer lacks when nothing changed it: the server says it is gone', () => {
		const r = reads();
		const screen = [item(1), item(2)];
		const t = r.send(screen);
		expect(show(r.land(t, [item(1)], screen))).toEqual(['1:old']);
	});

	it('leaves out an entry the page removed after the read went out, though the answer has it', () => {
		const r = reads();
		let screen = [item(1), item(2)];
		const t = r.send(screen);
		screen = screen.filter((e) => e.id !== 2);
		expect(show(r.land(t, [item(1), item(2)], screen))).toEqual(['1:old']);
	});

	it('decides in the tick that assigns: a change between the answer landing and the assignment still counts', () => {
		const r = reads();
		let screen = [item(1)];
		const t = r.send(screen);
		// the answer is in hand, but other reads hold the assignment back, and the change comes
		screen = change(screen, 1, 'event');
		expect(show(r.land(t, [item(1)], screen))).toEqual(['1:event']);
	});

	it('changes on every read: each answer is merged on its own, and the screen ends as the server is', () => {
		const r = reads();
		const server = [item(1), item(2), item(3)];
		let screen = [...server];
		for (let i = 0; i < 6; i++) {
			const t = r.send(screen);
			const answer = server.map((e) => ({ ...e })); // the server answers now ...
			server[i % 3] = { id: 1 + (i % 3), v: `n${i}` }; // ... and changes one more entry before the answer lands
			screen = change(screen, 1 + (i % 3), `n${i}`); // whose change reaches the page first
			screen = r.land(t, answer, screen) ?? screen;
		}
		expect(show(screen)).toEqual(show(server));
	});

	it('two reads landing in order: both apply', () => {
		const r = reads();
		const first = r.send([]);
		const second = r.send([]);
		const a = r.land(first, [item(1)], [])!;
		expect(show(r.land(second, [item(1), item(2)], a))).toEqual(['1:old', '2:old']);
	});

	it('two reads landing the other way: the older one is dropped, so it cannot take back what the newer brought', () => {
		const r = reads();
		const older = r.send([]);
		const newer = r.send([]);
		const screen = r.land(newer, [item(1), item(2)], [])!;
		expect(r.land(older, [item(1)], screen)).toBeNull();
		expect(show(screen)).toEqual(['1:old', '2:old']);
	});

	it('an older read that lands first still applies; the newer one lands after it', () => {
		const r = reads();
		const older = r.send([]);
		const newer = r.send([]);
		const a = r.land(older, [item(1)], [])!;
		expect(show(r.land(newer, [item(1), item(2)], a))).toEqual(['1:old', '2:old']);
	});
});

describe('the table page lists', () => {
	const asset = (id: number, is_leveraged: boolean) => ({ id, is_leveraged }) as Asset;
	const die = (id: number, used_at: string | null = null) => ({ id, used_at }) as BankedDie;
	const token = (plan_type: string, player_id: number) => ({ plan_type, player_id }) as PlanToken;

	it("assets: an older read does not undo carol's leverage, and the closing's appended peer stays", () => {
		const t = createTableReads();
		let screen = [asset(1, false), asset(2, false)];
		const ticket = t.assets.send(screen);
		screen = screen.map((a) => (a.id === 1 ? { ...a, is_leveraged: true } : a)); // asset.leveraged
		screen = [...screen, asset(9, false)]; // the Prologue closing appends a peer itself
		const next = t.assets.land(ticket, [asset(1, false), asset(2, false)], screen)!;
		expect(next.map((a) => `${a.id}:${a.is_leveraged}`)).toEqual(['1:true', '2:false', '9:false']);
	});

	it('banked dice: a read sent before a spend does not bring the die back', () => {
		const t = createTableReads();
		let screen = [die(1), die(2)];
		const ticket = t.bankedDice.send(screen);
		// DiceRollPanel's own write after the spend
		screen = screen.map((d) => (d.id === 1 ? { ...d, used_at: 'now' } : d));
		const next = t.bankedDice.land(ticket, [die(1), die(2)], screen)!;
		expect(next.map((d) => `${d.id}:${d.used_at ?? 'unspent'}`)).toEqual(['1:now', '2:unspent']);
	});

	it('banked dice: a die another tab spent is gone from the answer and stays gone', () => {
		const t = createTableReads();
		const screen = [die(1), die(2)];
		const ticket = t.bankedDice.send(screen);
		expect(t.bankedDice.land(ticket, [die(2)], screen)!.map((d) => d.id)).toEqual([2]);
	});

	it('plan tokens: a cleared token goes, a new one arrives, and the key is plan and player', () => {
		const t = createTableReads();
		const screen = [token('seek_answers', 1), token('spread_rumors', 2)];
		const ticket = t.planTokens.send(screen);
		const next = t.planTokens.land(ticket, [token('spread_rumors', 2), token('seek_answers', 2)], screen)!;
		expect(next.map((k) => `${k.plan_type}:${k.player_id}`)).toEqual(['spread_rumors:2', 'seek_answers:2']);
	});

	it('plan tokens: an older read landing after a newer one is dropped, so a cleared token stays cleared', () => {
		const t = createTableReads();
		const older = t.planTokens.send([]);
		const newer = t.planTokens.send([]);
		const screen = t.planTokens.land(newer, [], [])!;
		expect(t.planTokens.land(older, [token('seek_answers', 1)], screen)).toBeNull();
	});

	it('secrets: an older read landing after a newer one cannot take back a secret the viewer just learned', () => {
		const t = createTableReads();
		const older = t.secrets.send([]);
		const newer = t.secrets.send([]);
		const learned = { id: 5, text: 'the vault is empty' } as Secret;
		const screen = t.secrets.land(newer, [learned], [])!;
		expect(t.secrets.land(older, [], screen)).toBeNull();
		expect(screen).toHaveLength(1);
	});

	it('secrets: a secret the screen holds that the answer no longer lists is not kept, and an older answer that lists it cannot bring it back', () => {
		const t = createTableReads();
		const secret = (id: number) => ({ id, text: `s${id}` }) as Secret;
		let screen = [secret(1), secret(2)];
		const older = t.secrets.send(screen); // lists both
		const newer = t.secrets.send(screen);
		screen = t.secrets.land(newer, [secret(2)], screen)!; // the server no longer shows the viewer secret 1
		expect(screen.map((x) => x.id)).toEqual([2]);
		expect(t.secrets.land(older, [secret(1), secret(2)], screen)).toBeNull();
	});
});
