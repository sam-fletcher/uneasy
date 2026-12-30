// What counts as the viewer's own move, and for how long what it draws may move.

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { createOwnMove, isMove, NOT_A_MOVE, OWN_MOVE_HANG_MS, OWN_MOVE_MAX_MS, OWN_MOVE_MIN_MS } from './ownMove';

function tab() {
	const clock = { now: 0, busy: false };
	return { clock, own: createOwnMove({ busy: () => clock.busy, now: () => clock.now }) };
}

describe("the window after the tab's own move", () => {
	it('is shut until a move goes out, and open while it is', () => {
		const { own } = tab();
		expect(own.active()).toBe(false);
		own.send();
		expect(own.active()).toBe(true);
	});

	it('gives up on a write that hangs, and opens again if it is answered after all', () => {
		const { own, clock } = tab();
		const answered = own.send();
		clock.now = OWN_MOVE_HANG_MS - 1;
		expect(own.active()).toBe(true);
		clock.now = OWN_MOVE_HANG_MS;
		expect(own.active()).toBe(false);
		answered(true);
		expect(own.active()).toBe(true);
	});

	it('counts each write from its own send', () => {
		// The later of two unanswered writes has time left after the earlier one's has run out...
		const two = tab();
		two.own.send();
		two.clock.now = 500;
		two.own.send();
		two.clock.now = OWN_MOVE_HANG_MS;
		expect(two.own.active()).toBe(true);
		two.clock.now = OWN_MOVE_HANG_MS + 500;
		expect(two.own.active()).toBe(false);
		// ...and an answered one gives a hung one no more.
		const one = tab();
		one.own.send();
		one.clock.now = 500;
		one.own.send()(true);
		one.clock.now = OWN_MOVE_HANG_MS;
		expect(one.own.active()).toBe(false);
	});

	it('lasts past the answer, for the reads that draw the move', () => {
		const { own, clock } = tab();
		own.send()(true);
		clock.now = OWN_MOVE_MIN_MS - 1;
		expect(own.active()).toBe(true);
		clock.now = OWN_MOVE_MIN_MS;
		expect(own.active()).toBe(false);
	});

	it('lasts longer while the API is busy, up to a limit', () => {
		const { own, clock } = tab();
		own.send()(true);
		clock.busy = true;
		clock.now = OWN_MOVE_MAX_MS - 1;
		expect(own.active()).toBe(true);
		clock.now = OWN_MOVE_MAX_MS;
		expect(own.active()).toBe(false);
	});

	it('shuts at once on a refused or lost move, but not while another is out', () => {
		const { own, clock } = tab();
		const first = own.send();
		const second = own.send();
		first(false);
		first(false); // told twice is told once
		expect(own.active()).toBe(true);
		second(false);
		expect(own.active()).toBe(false);
		clock.busy = true;
		expect(own.active()).toBe(false);
	});

	it('tells each listener as a move goes out, with the window already open', () => {
		const { own } = tab();
		const heard: boolean[] = [];
		const stop = own.onSend(() => heard.push(own.active()));
		own.send();
		stop();
		own.send();
		expect(heard).toEqual([true]);
	});

	it('stays open while a phase change the move made is still being read', () => {
		const { own, clock } = tab();
		let holding = true;
		own.send()(true);
		own.liveRead(() => holding);
		clock.now = OWN_MOVE_MAX_MS * 2;
		expect(own.active()).toBe(true);
		holding = false;
		expect(own.active()).toBe(false);
	});

	it("takes nothing from a phase change that wasn't this tab's", () => {
		const { own } = tab();
		own.liveRead(() => true);
		expect(own.active()).toBe(false);
	});

	it('moves nothing while something covers the table', () => {
		const { own } = tab();
		own.send();
		const lift = own.cover();
		const also = own.cover();
		expect(own.active()).toBe(false);
		lift();
		lift();
		expect(own.active()).toBe(false);
		also();
		expect(own.active()).toBe(true);
	});
});

// ── Every write the client makes is a move, or is listed as not one ────────────────────────────

/** The POSTs that move the game on, after each prefix. A new write goes here, or into NOT_A_MOVE
 *  (ownMove.ts) if it changes nothing about whose step it is. */
const MOVES: Record<string, string> = {
	'/plans/1/':
		'advance-liaise amend-decree answer-question ask-question bout-declare bout-respond ' +
		'break-resource break-self break-target call-roll cast-roll challenge-duel complete ' +
		'counter-demand create-artifact declare-truth decline-council demand-leverage demand-narrate ' +
		'demand-retarget draft-choice elect-champion enact-law end-event fair-trade finalize-peers ' +
		'give-peer guest-choice guest-roll hide-source host-choice insist-host-mar introductions-arrival ' +
		'introductions-mar introductions-marginalia join-council join-war keep-secret make-choice ' +
		'make-step mar-choice messy-break pay-battle-cost propose-peace reaim redelay-reveal request-take-consent ' +
		'resolve-host-mar respond-challenge respond-take-consent reveal-secret riposte-break ' +
		'seek-cast-roll seek-forfeit-step select-stakes set-addendum share-choice skip-amend sp-cast-roll ' +
		'sp-decline-counter sp-forfeit-step sr-cast-roll sr-counter-rumor sr-forfeit-step start-debate ' +
		'take-surrender-asset veto-question vote-peace withdraw-peace',
	'/rolls/1/': 'call-vote intent leverage ready skip-vote use-banked-die vote',
	'/tables/1/':
		'end-scene ending-vote prepare-plan prologue/choose prologue/closing-ready prologue/extra-peer ' +
		'refresh-assets replace-main-character scenes scenes/1/answer scenes/1/claim-peer shake-up/commit ' +
		'shake-up/pick shake-up/spend shake-up/withdraw start-prologue',
	'/': 'late-arrivals/1/arrive reveals/1/submit',
};

/** The writes on a route that is otherwise no move, which say so where they are sent. */
const SAID = ['PUT /assets/1'];

/** Where the bracket opened just before `from` closes, skipping over nested ones. */
function closing(source: string, from: number): number {
	let depth = 1;
	let i = from;
	for (; depth > 0 && i < source.length; i++) {
		if ('({['.includes(source[i])) depth++;
		else if (')}]'.includes(source[i])) depth--;
	}
	return i - 1;
}

/** A path as it is written, with each `${…}` filled: `1` for a whole segment, nothing for a tail. */
function filled(template: string): string {
	let path = '';
	for (let i = 0; i < template.length; i++) {
		if (template.startsWith('${', i)) {
			if (path.endsWith('/')) path += '1';
			i = closing(template, i + 2);
		} else path += template[i];
	}
	return path;
}

/** A source without its comments, which may name anything. */
const bare = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** How often a source names `apiFetch` other than to import it. */
const mentions = (source: string) =>
	bare(source)
		.replace(/^import\b[^;]*;/gm, '')
		.match(/\bapiFetch\b/g)?.length ?? 0;

/** Each `apiFetch` call in a source, with its path and method. */
function calls(source: string): { method: string; path: string; saysMove: boolean }[] {
	const found: { method: string; path: string; saysMove: boolean }[] = [];
	const call = /\bapiFetch(<[^()]*>)?\(/g;
	for (let m = call.exec(source); m; m = call.exec(source)) {
		if (/function\s+$/.test(source.slice(0, m.index))) continue; // the helper itself
		const from = m.index + m[0].length;
		const args = source.slice(from, closing(source, from)).trim();
		const quote = args[0];
		// The path ends at its own quote; one inside a `${…}` is skipped over.
		let end = 1;
		for (; end < args.length && args[end] !== quote; end++) {
			if (args.startsWith('${', end)) end = closing(args, end + 2);
		}
		if (!"'`".includes(quote) || end >= args.length) throw new Error(`a path this test cannot read: ${args}`);
		const init = args.slice(end + 1);
		const method = /keyedPost\(/.test(init) ? 'POST' : (/method:\s*'(\w+)'/.exec(init)?.[1] ?? null);
		if (method == null && init.replace(/[\s,{}]|signal(:\s*[\w.?]+)?/g, '') !== '') {
			throw new Error(`a method this test cannot read: ${args}`);
		}
		found.push({ method: method ?? 'GET', path: filled(args.slice(1, end)), saysMove: /\bmove:\s*true\b/.test(init) });
	}
	return found;
}

const SRC = join(import.meta.dirname, '..', '..');
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
	.filter((f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts'))
	.map((f) => ({ file: f.split(sep).join('/'), text: readFileSync(join(SRC, f), 'utf8') }));

describe("every write the client makes is a move or isn't", () => {
	const api = sources.filter((s) => s.file.startsWith('lib/api/') && s.file !== 'lib/api/client.ts');
	const writes = api.flatMap((s) => calls(bare(s.text))).filter((c) => c.method !== 'GET');

	it('reads them all', () => {
		expect(writes.length).toBeGreaterThan(80);
		// Every mention in lib/api is a call read above: not one under another name, or written so the
		// reader steps over it.
		const unread = api.filter((s) => mentions(s.text) !== calls(bare(s.text)).length);
		expect(unread.map((s) => s.file)).toEqual([]);
		const renamed = api.filter((s) => /\bapiFetch\s+as\b/.test(bare(s.text)));
		expect(renamed.map((s) => s.file)).toEqual([]);
		// A request made some other way would pass this test by unseen.
		const raw = api.filter((s) => /\bfetch\b|sendBeacon|XMLHttpRequest/.test(bare(s.text)));
		expect(raw.map((s) => s.file)).toEqual([]);
		const elsewhere = sources.filter(
			(s) =>
				!s.file.startsWith('lib/api/') &&
				/\bapiFetch\(|\{[^}]*\bapiFetch\b[^}]*\}\s*from|\bfetch\(\s*[`'"]\/api|sendBeacon|XMLHttpRequest/.test(s.text),
		);
		expect(elsewhere.map((s) => s.file)).toEqual([]);
	});

	it('lists every move', () => {
		const moves = writes.filter((c) => isMove(c.method, c.path, c.saysMove)).map((c) => `${c.method} ${c.path}`);
		const listed = Object.entries(MOVES)
			.flatMap(([prefix, names]) => names.split(' ').map((n) => `POST ${prefix}${n}`))
			.concat(SAID);
		expect([...new Set(moves)].sort()).toEqual(listed.sort());
	});

	it('counts the choice panel’s promote, and no other edit of an asset', () => {
		const edits = writes.filter((c) => c.method === 'PUT' && c.path === '/assets/1');
		expect(edits.map((c) => isMove(c.method, c.path, c.saysMove)).sort()).toEqual([false, true]);
	});

	it('has no pattern that matches nothing', () => {
		const stale = NOT_A_MOVE.filter((p) => !writes.some((c) => p.test(c.path.split('?')[0])));
		expect(stale.map(String)).toEqual([]);
	});
});
