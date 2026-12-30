import { describe, it, expect } from 'vitest';
import type { Asset, BankedDie, PlanToken, RecordRow, Secret } from '#lib/api/index.js';
import { createMarkedReads, createNewestReads, createTableReads, type ReadRule } from './listReads';
import { markWrites, startListRead, tableReads, type WSContext } from '../../routes/table/[id]/ws-handlers';

// Each case plays the order of sends, changes and landings by hand, so the order is pinned rather than
// hoped for (no timers, no network). The enumeration at the end plays every order of two reads and one
// change against a model of the server, for each rule.

interface Item {
	id: number;
	v: string;
}
const item = (id: number, v = 'old'): Item => ({ id, v });
const show = (list: readonly Item[] | null) => list?.map((e) => `${e.id}:${e.v}`);
const change = (list: Item[], id: number, v: string) => list.map((e) => (e.id === id ? { ...e, v } : e));
const marked = (screenOnly: 'keep' | 'changed' = 'keep') => createMarkedReads<Item>((e) => e.id, screenOnly);

describe('createNewestReads: a list only reads write', () => {
	it('applies an answer, whole', () => {
		const r = createNewestReads<Item>();
		expect(show(r.land(r.send([]), [item(1), item(2)], []))).toEqual(['1:old', '2:old']);
	});

	it('two reads landing in order: both apply, and the newer replaces the older', () => {
		const r = createNewestReads<Item>();
		const first = r.send([]);
		const second = r.send([]);
		const a = r.land(first, [item(1, 'a')], [])!;
		expect(show(r.land(second, [item(1, 'b'), item(2)], a))).toEqual(['1:b', '2:old']);
	});

	it('two reads landing the other way: the older is dropped, so it cannot take back what the newer brought', () => {
		const r = createNewestReads<Item>();
		const older = r.send([]);
		const newer = r.send([]);
		const screen = r.land(newer, [item(2)], [])!;
		expect(r.land(older, [item(1), item(2)], screen)).toBeNull();
		expect(show(screen)).toEqual(['2:old']);
	});

	it('what the server stops listing goes: nothing the screen holds is kept', () => {
		const r = createNewestReads<Item>();
		const screen = [item(1), item(2)];
		expect(show(r.land(r.send(screen), [item(2)], screen))).toEqual(['2:old']);
	});
});

describe('createMarkedReads: a list changes also patch', () => {
	it('applies an answer nothing changed, whole', () => {
		const r = marked();
		const screen = [item(1)];
		expect(show(r.land(r.send(screen), [item(1), item(2, 'new')], screen))).toEqual(['1:old', '2:new']);
	});

	it('does not count a change made before the read went out', () => {
		const r = marked();
		const before = [item(1)];
		const screen = change(before, 1, 'newer');
		r.wrote(before, screen);
		const t = r.send(screen);
		expect(show(r.land(t, [item(1, 'newer')], screen))).toEqual(['1:newer']);
	});

	it("keeps the screen's copy of an entry changed after the read went out", () => {
		const r = marked();
		let screen = [item(1), item(2)];
		const t = r.send(screen); // the server answers before the change ...
		const next = change(screen, 1, 'event'); // ... and the change arrives first
		r.wrote(screen, next);
		screen = next;
		expect(show(r.land(t, [item(1), item(2, 'server')], screen))).toEqual(['1:event', '2:server']);
	});

	it('decides in the tick that assigns: a change between the answer landing and the assignment still counts', () => {
		const r = marked();
		let screen = [item(1)];
		const t = r.send(screen);
		const next = change(screen, 1, 'event');
		r.wrote(screen, next);
		screen = next;
		expect(show(r.land(t, [item(1)], screen))).toEqual(['1:event']);
	});

	it("keeps an entry only the screen has when 'keep': whether an event brought it or the page appended it itself", () => {
		const r = marked('keep');
		let screen = [item(1)];
		const t = r.send(screen);
		const next = [...screen, item(7)]; // an event's
		r.wrote(screen, next);
		screen = [...next, item(8)]; // the page's own append: not said to anyone
		expect(show(r.land(t, [item(1)], screen))).toEqual(['1:old', '7:old', '8:old']);
	});

	it("drops an entry only the screen has when 'changed', unless a change since put it there", () => {
		const r = marked('changed');
		let screen = [item(1), item(2)];
		const t = r.send(screen); // the answer lists neither: the server has dropped 1 and 2
		const next = change(screen, 1, 'spent'); // the page patched 1
		r.wrote(screen, next);
		screen = next;
		expect(show(r.land(t, [], screen))).toEqual(['1:spent']);
	});

	it('leaves out an entry the page removed after the read went out, though the answer has it', () => {
		const r = marked();
		let screen = [item(1), item(2)];
		const t = r.send(screen);
		const next = screen.filter((e) => e.id !== 2);
		r.wrote(screen, next);
		screen = next;
		expect(show(r.land(t, [item(1), item(2)], screen))).toEqual(['1:old']);
	});

	it('two reads overlapping and landing in the normal order, with a change between their answers: the newer wins', () => {
		// The reviewer's case on 3eddbd04: die 1 unspent and entry 2 revised after A is answered and before B is.
		const r = marked('changed');
		const screen = [item(1, 'unspent'), item(2, 'old text')];
		const a = r.send(screen);
		const b = r.send(screen);
		const afterA = r.land(a, [item(1, 'unspent'), item(2, 'old text')], screen)!; // a read's own assignment
		const afterB = r.land(b, [item(2, 'new text')], afterA)!;
		expect(show(afterB)).toEqual(['2:new text']);
	});

	it('two reads landing the other way: the older one is dropped', () => {
		const r = marked();
		const older = r.send([]);
		const newer = r.send([]);
		const screen = r.land(newer, [item(1), item(2)], [])!;
		expect(r.land(older, [item(1)], screen)).toBeNull();
	});
});

describe('the table page lists', () => {
	const asset = (id: number, is_leveraged: boolean) => ({ id, is_leveraged }) as Asset;
	const die = (id: number, used_at: string | null = null) => ({ id, used_at }) as BankedDie;
	const token = (plan_type: string, player_id: number) => ({ plan_type, player_id }) as PlanToken;
	const secret = (id: number) => ({ id, text: `s${id}` }) as Secret;
	const names = (list: readonly BankedDie[] | readonly Asset[]) => list.map((e) => e.id);

	it("assets: an older read does not undo carol's leverage, and the closing's appended peer stays", () => {
		const t = createTableReads();
		let screen = [asset(1, false), asset(2, false)];
		const ticket = t.assets.send(screen);
		const leveraged = screen.map((a) => (a.id === 1 ? { ...a, is_leveraged: true } : a)); // asset.leveraged
		t.assets.wrote(screen, leveraged);
		screen = [...leveraged, asset(9, false)]; // the Prologue closing appends a peer itself
		const next = t.assets.land(ticket, [asset(1, false), asset(2, false)], screen)!;
		expect(next.map((a) => `${a.id}:${a.is_leveraged}`)).toEqual(['1:true', '2:false', '9:false']);
	});

	it("record rows: a row an event changed keeps the screen's whole row, and the other rows come from the answer", () => {
		const t = createTableReads();
		const row = (n: number, text: string) =>
			({ row_number: n, entries: [{ id: n, text }], plans: [] }) as unknown as RecordRow;
		let screen = [row(3, 'old'), row(4, 'old')];
		const ticket = t.recordRows.send(screen);
		const patched = [row(3, 'event'), screen[1]];
		t.recordRows.wrote(screen, patched);
		screen = patched;
		const next = t.recordRows.land(ticket, [row(3, 'answer'), row(4, 'answer')], screen)!;
		expect(next.map((r) => (r.entries[0] as unknown as { text: string }).text)).toEqual(['event', 'answer']);
	});

	it('banked dice: a read sent before a spend does not bring the die back', () => {
		const t = createTableReads();
		const screen = [die(1), die(2)];
		const ticket = t.bankedDice.send(screen);
		const spent = screen.map((d) => (d.id === 1 ? { ...d, used_at: 'now' } : d)); // DiceRollPanel's own write
		t.bankedDice.wrote(screen, spent);
		const next = t.bankedDice.land(ticket, [die(1), die(2)], spent)!;
		expect(next.map((d) => `${d.id}:${d.used_at ?? 'unspent'}`)).toEqual(['1:now', '2:unspent']);
	});

	it('banked dice: a die another tab spent is gone from the answer and stays gone', () => {
		const t = createTableReads();
		const screen = [die(1), die(2)];
		const ticket = t.bankedDice.send(screen);
		expect(names(t.bankedDice.land(ticket, [die(2)], screen)!)).toEqual([2]);
	});

	it('plan tokens: a cleared token goes, a new one arrives, and an older read cannot bring it back', () => {
		const t = createTableReads();
		const screen = [token('seek_answers', 1), token('spread_rumors', 2)];
		const older = t.planTokens.send(screen);
		const newer = t.planTokens.send(screen);
		const next = t.planTokens.land(newer, [token('spread_rumors', 2), token('seek_answers', 2)], screen)!;
		expect(next.map((k) => `${k.plan_type}:${k.player_id}`)).toEqual(['spread_rumors:2', 'seek_answers:2']);
		expect(t.planTokens.land(older, screen, next)).toBeNull();
	});

	it('secrets: one the server stops listing is not kept, and an older answer that lists it cannot bring it back', () => {
		const t = createTableReads();
		let screen = [secret(1), secret(2)];
		const older = t.secrets.send(screen); // lists both
		const newer = t.secrets.send(screen);
		screen = t.secrets.land(newer, [secret(2)], screen)!; // the server no longer shows the viewer secret 1
		expect(screen.map((x) => x.id)).toEqual([2]);
		expect(t.secrets.land(older, [secret(1), secret(2)], screen)).toBeNull();
	});
});

// ── every order of two reads and one change, against a model of the server ───────────────────────────
//
// The page's ways of learning are a read's answer and a change (an event, or the page's own patch). Their
// orders are not fixed: the server may answer a read before or after the change, an answer may land
// before or after the change reaches the page, and two reads may land either way round. Rather than pick
// cases, this plays every order of [send A, send B, land A, land B, change] (A is sent first) with every
// choice of what each answer holds (before or after the change), against a server that holds the
// truth, and checks that the final screen is the server's last word. For a list only reads write, the
// change is a third read sent after it. Orders where the change reaches the page before a read goes out
// force that read's answer to hold the change.

interface Model {
	/** What the server holds before and after the change. */
	before: Item[];
	after: Item[];
	/** The page's write when the change reaches it: from the screen to the screen. */
	patch: (screen: Item[]) => Item[];
	/** Entries as the player sees them: a spent entry is not a die to offer. */
	visible: (list: readonly Item[]) => string[];
}
const visible = (list: readonly Item[]) => list.filter((e) => e.v !== 'spent').map((e) => `${e.id}:${e.v}`);
const MODELS: Record<string, Model> = {
	'an entry revised': {
		before: [item(1), item(2)],
		after: [item(1), item(2, 'revised')],
		patch: (s) => change(s, 2, 'revised'),
		visible,
	},
	'an entry added': {
		before: [item(1)],
		after: [item(1), item(3, 'added')],
		patch: (s) => (s.some((e) => e.id === 3) ? s : [...s, item(3, 'added')]),
		visible,
	},
	'an entry spent (the server stops listing it)': {
		before: [item(1), item(2)],
		after: [item(2)],
		patch: (s) => change(s, 1, 'spent'),
		visible,
	},
};

type Step = 'sA' | 'sB' | 'sC' | 'lA' | 'lB' | 'lC' | 'E';
function orders(steps: Step[], before: [Step, Step][]): Step[][] {
	if (steps.length === 0) return [[]];
	const out: Step[][] = [];
	for (const s of steps) {
		if (before.some(([a, b]) => b === s && steps.includes(a))) continue;
		for (const rest of orders(
			steps.filter((x) => x !== s),
			before,
		))
			out.push([s, ...rest]);
	}
	return out;
}
const clone = (list: Item[]) => list.map((e) => ({ ...e }));
const ORDER_RULES = (steps: Step[]): [Step, Step][] =>
	(
		[
			['sA', 'sB'],
			['sB', 'sC'],
			['sA', 'lA'],
			['sB', 'lB'],
			['sC', 'lC'],
		] as [Step, Step][]
	).filter(([a, b]) => steps.includes(a) && steps.includes(b));

type MarkedReads = ReadRule<Item> & { wrote: (before: readonly Item[], after: readonly Item[]) => void };

/** What the page does with a list: a read goes out, its answer is assigned, a change is written. */
interface Driver {
	send(): unknown;
	land(handle: unknown, answer: Item[]): void;
	patch(change: (screen: Item[]) => Item[]): void;
	screen(): Item[];
}
/** The bare rule: the test says `wrote` itself. */
function bareDriver(make: () => MarkedReads, initial: Item[]): Driver {
	const rule = make();
	let screen = clone(initial);
	return {
		send: () => rule.send(screen),
		land(handle, answer) {
			screen = rule.land(handle as number, answer, screen) ?? screen;
		},
		patch(change) {
			const next = change(screen);
			rule.wrote(screen, next);
			screen = next;
		},
		screen: () => screen,
	};
}
/**
 * The page's own path: a context whose writes to `assets` say so as the page's do (`markWrites`), reads
 * assigned through `startListRead`. The banked dice's spend is said by the page's binding, so it is said
 * here, and not by the context.
 */
function contextDriver(list: 'assets' | 'bankedDice', initial: Item[]): Driver {
	const ctx = { assets: [], bankedDice: [], secrets: [], planTokens: [], recordRows: [] } as unknown as WSContext;
	const lists = ctx as unknown as Record<string, Item[]>;
	lists[list] = clone(initial);
	markWrites(ctx, ['assets']);
	return {
		send: () => startListRead(ctx, list),
		land: (handle, answer) => (handle as (a: never) => void)(answer as never),
		patch(change) {
			const before = lists[list];
			const next = change(before);
			if (list === 'bankedDice') (tableReads(ctx).bankedDice as unknown as MarkedReads).wrote(before, next);
			lists[list] = next;
		},
		screen: () => lists[list],
	};
}

/**
 * Plays every order for a list, and returns each order that ends wrong.
 * `followUp`: the change also asks for the list again (a read C, sent after the change reached the
 * server, answered with it), as every spend, grant and ranking update does.
 */
function failuresWithPatch(
	make: (initial: Item[]) => Driver,
	model: Model,
	followUp: boolean,
	/** False: the change is one no event or patch told the page of (the socket missed it, or it is what a resync is for): only a read can bring it. */
	heard = true,
): string[] {
	const failures: string[] = [];
	const steps: Step[] = !heard
		? ['sA', 'sB', 'lA', 'lB']
		: followUp
			? ['sA', 'sB', 'sC', 'lA', 'lB', 'lC', 'E']
			: ['sA', 'sB', 'lA', 'lB', 'E'];
	for (const order of orders(steps, ORDER_RULES(steps))) {
		for (const aAfter of [false, true]) {
			for (const bAfter of [false, true]) {
				// B is sent last and answered with the change: it is the newest word on the server.
				if (!heard && !bAfter) continue;
				const eAt = heard ? order.indexOf('E') : -1;
				// A change that reached the page before a read went out is in that read's answer.
				if (heard && order.indexOf('sA') > eAt && !aAfter) continue;
				if (heard && order.indexOf('sB') > eAt && !bAfter) continue;
				const page = make(model.before);
				const handles: Record<string, unknown> = {};
				for (const step of order) {
					if (step === 'sA' || step === 'sB' || step === 'sC') handles[step] = page.send();
					else if (step === 'E') page.patch(model.patch);
					else {
						const read = step === 'lA' ? 'sA' : step === 'lB' ? 'sB' : 'sC';
						const holdsChange = step === 'lC' || (step === 'lA' ? aAfter : bAfter);
						page.land(handles[read], clone(holdsChange ? model.after : model.before));
					}
				}
				const want = model.visible(model.after).join(' ');
				const got = model.visible(page.screen()).join(' ');
				if (got !== want)
					failures.push(
						`${order.join(' ')} | A ${aAfter ? 'holds the change' : 'old'}, B ${bAfter ? 'holds the change' : 'old'} → ${got}`,
					);
			}
		}
	}
	return failures;
}

describe("every order of two reads and one change ends with the server's last word", () => {
	for (const [name, model] of Object.entries(MODELS)) {
		const goes = name.includes('stops listing');
		const added = name.includes('added');
		if (!goes) {
			it(`marked reads that keep screen-only entries, for ${name}`, () => {
				expect(failuresWithPatch((i) => bareDriver(() => marked('keep'), i), model, false)).toEqual([]);
			});
		}
		// A list whose entries go (the banked dice) is patched only by a spend. Its other changes reach it
		// by a read, which always follows. Without that read, an answer that already holds the change and
		// lands before the page's patch leaves the patch nothing to mark (it changes nothing), and an older
		// answer still out can take the change back: the read that follows heals it.
		if (!goes && !added) {
			it(`marked reads that drop unchanged screen-only entries, for ${name}`, () => {
				expect(failuresWithPatch((i) => bareDriver(() => marked('changed'), i), model, false)).toEqual([]);
			});
		}
		it(`marked reads that drop unchanged screen-only entries, with the change's own read after it, for ${name}`, () => {
			expect(failuresWithPatch((i) => bareDriver(() => marked('changed'), i), model, true)).toEqual([]);
		});
		if (!goes) {
			it(`marked reads that keep screen-only entries, with the change's own read after it, for ${name}`, () => {
				expect(failuresWithPatch((i) => bareDriver(() => marked('keep'), i), model, true)).toEqual([]);
			});
		}
	}

	// The same orders through the page's own path: the context's setters say `wrote` for the socket's
	// writes (markWrites), a read assigns through startListRead. A read's own assignment must not count as
	// a change: it did, and the newer of two overlapping reads then kept the older one's copies.
	for (const [name, model] of Object.entries(MODELS)) {
		if (!name.includes('stops listing')) {
			it(`through the context, assets, for ${name}`, () => {
				expect(failuresWithPatch((i) => contextDriver('assets', i), model, false)).toEqual([]);
				expect(failuresWithPatch((i) => contextDriver('assets', i), model, true)).toEqual([]);
			});
		}
		it(`through the context, banked dice, with the spend's own read after it, for ${name}`, () => {
			expect(failuresWithPatch((i) => contextDriver('bankedDice', i), model, true)).toEqual([]);
		});
	}

	// A change no event told the page of (the socket missed it; it is what a resync, or refreshPlans, reads
	// for): only a read can bring it, so the newest read's answer must be what the screen ends with, even
	// after an older read landed first. A read's own assignment counted as a change made the newer answer
	// keep the older one's copies.
	for (const [name, model] of Object.entries(MODELS)) {
		const goes = name.includes('stops listing');
		if (!goes) {
			it(`an unheard change, bare marked reads that keep screen-only entries, for ${name}`, () => {
				expect(failuresWithPatch((i) => bareDriver(() => marked('keep'), i), model, false, false)).toEqual([]);
			});
			it(`an unheard change, through the context, assets, for ${name}`, () => {
				expect(failuresWithPatch((i) => contextDriver('assets', i), model, false, false)).toEqual([]);
			});
		}
		it(`an unheard change, through the context, banked dice, for ${name}`, () => {
			expect(failuresWithPatch((i) => contextDriver('bankedDice', i), model, false, false)).toEqual([]);
		});
	}

	// A list only reads write: the change's event asks for the list again, a third read sent after it.
	it('newest reads: three reads sent in turn, any order of landing, any answers older than the last', () => {
		const model = MODELS['an entry spent (the server stops listing it)'];
		const failures: string[] = [];
		const lands = [
			['lA', 'lB', 'lC'],
			['lA', 'lC', 'lB'],
			['lB', 'lA', 'lC'],
			['lB', 'lC', 'lA'],
			['lC', 'lA', 'lB'],
			['lC', 'lB', 'lA'],
		];
		for (const order of lands) {
			for (const holds of [0, 1, 2, 3]) {
				// 0: A and B old; 1: A changed; 2: B changed; 3: both. C is sent after the change: always the new list.
				const rule = createNewestReads<Item>();
				let screen = clone(model.before);
				const t = [rule.send(screen), rule.send(screen), rule.send(screen)];
				for (const step of order) {
					const i = { lA: 0, lB: 1, lC: 2 }[step as 'lA' | 'lB' | 'lC'];
					const after = i === 2 || (i === 0 && (holds & 1) === 1) || (i === 1 && (holds & 2) === 2);
					screen = rule.land(t[i], clone(after ? model.after : model.before), screen) ?? screen;
				}
				if (model.visible(screen).join() !== model.visible(model.after).join())
					failures.push(`${order.join(' ')} holds=${holds} → ${model.visible(screen).join(' ')}`);
			}
		}
		expect(failures).toEqual([]);
	});

	it('the enumeration reaches orders that matter: distinct orders, and more with the follow-up read', () => {
		const few: Step[] = ['sA', 'sB', 'lA', 'lB', 'E'];
		const many: Step[] = ['sA', 'sB', 'sC', 'lA', 'lB', 'lC', 'E'];
		const a = orders(few, ORDER_RULES(few));
		const b = orders(many, ORDER_RULES(many));
		expect(a.length).toBeGreaterThanOrEqual(15);
		expect(b.length).toBeGreaterThan(100);
		expect(new Set(b.map((o) => o.join())).size).toBe(b.length);
	});
});
