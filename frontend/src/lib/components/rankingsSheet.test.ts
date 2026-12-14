import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import TrackBoard from './phases/prologue/TrackBoard.svelte';
import RankingsSheet from './table/RankingsSheet.svelte';
import TableTitleBar from './table/TableTitleBar.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import { marksOf } from '#lib/projectedRankings.js';
import type { Game, Player, ProjectedRankings, Ranking } from '#lib/api/index.js';

/*
 * The Rankings sheet: a podium in the title bar and the board it opens. What a
 * player sees is checked by what the components emit, rendered through
 * svelte/server (no DOM). The sheet's contents sit in RetinueSheet, which draws
 * nothing while shut, so the board itself is rendered here through TrackBoard
 * with the same props the sheet gives it; the sheet's own logic (which chip is
 * shown) is in lib/rankingsSheet.test.ts.
 */

const read = (...rel: string[]) => readFileSync(join(__dirname, ...rel), 'utf8');
const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;

const player = (id: number, name: string) =>
	({ id, game_id: 1, account_id: id, display_name: name, seat_order: id }) as Player;
const players = [player(1, 'alice'), player(2, 'bob'), player(3, 'carol')];

const rk = (id: number, category: Ranking['category'], rank: number, player_id: number | null): Ranking => ({
	id,
	game_id: 1,
	player_id,
	category,
	rank,
});
// Three players: the dummies hold ranks 1 and 5.
const now: Ranking[] = (['power', 'knowledge', 'esteem'] as const).flatMap((c, i) => [
	rk(i * 10 + 1, c, 1, null),
	rk(i * 10 + 2, c, 2, 1),
	rk(i * 10 + 3, c, 3, 2),
	rk(i * 10 + 4, c, 4, 3),
	rk(i * 10 + 5, c, 5, null),
]);

const marks = marksOf([
	{ player_id: 3, category: 'power', mark: 'up', shift: 1 },
	{ player_id: 2, category: 'power', mark: 'down', shift: 1 },
	{ player_id: 3, category: 'knowledge', mark: 'up', shift: 2 },
]);
// A piece is `class="chip …"`: not chip-head or chip-name.
const pieces = (out: string) => out.match(/class="chip(?: [^"]*)?"/g) ?? [];
const board = (m: ReturnType<typeof marksOf> | null) =>
	html(TrackBoard, { players, rankings: now, currentPlayerID: 1, marks: m });

describe("the After board's arrows", () => {
	it('mark each player who moves, once, and name them for a screen reader', () => {
		const out = board(marks);
		expect(out.match(/class="move-mark[ "]/g)).toHaveLength(3);
		expect(out).toContain('aria-label="carol climbs one place at the next rank update"');
		expect(out).toContain('aria-label="bob falls one place at the next rank update"');
		expect(out).toContain('aria-label="carol climbs two places at the next rank update"');
	});

	it('draw the double arrow for more than one place, in both directions', () => {
		const climb = html(TrackBoard, {
			players,
			rankings: now,
			marks: marksOf([{ player_id: 3, category: 'power', mark: 'up', shift: 2 }]),
		});
		const fall = html(TrackBoard, {
			players,
			rankings: now,
			marks: marksOf([{ player_id: 1, category: 'power', mark: 'down', shift: 2 }]),
		});
		const single = html(TrackBoard, {
			players,
			rankings: now,
			marks: marksOf([{ player_id: 1, category: 'power', mark: 'down', shift: 1 }]),
		});
		const d = (out: string) => out.match(/<path d="(M12[^"]*)"/)?.[1] ?? '';
		expect(d(climb)).toContain('M6 9l6-6 6 6');
		expect(d(fall)).toContain('M6 15l6 6 6-6');
		expect(d(single)).not.toContain('M6 15');
	});

	it('are never an equals sign: the board holds no choice to defend', () => {
		expect(board(marks)).not.toContain('M5 9.5h14');
	});

	it('are drawn on the After board only: Now keeps the strip, with no arrow in it', () => {
		const nowBoard = board(new Map());
		expect(nowBoard).not.toContain('move-mark');
		// The strip is reserved on every piece of both boards, so the pieces are
		// the same size whichever chip is showing.
		expect(pieces(nowBoard)).toHaveLength(9);
		expect(pieces(nowBoard).every((c) => c.includes('marked'))).toBe(true);
		expect(pieces(board(marks)).every((c) => c.includes('marked'))).toBe(true);
	});

	it('a board with no marks (row 13, the Shake-Up) reserves nothing', () => {
		expect(pieces(board(null))).toHaveLength(9);
		expect(board(null)).not.toContain('marked');
	});

	it("sit out of the flow at the piece's right edge, so they move nothing", () => {
		const css = declarations(styleOf(read('phases', 'prologue', 'TrackBoard.svelte')));
		const rule = (p: string) => css.find((d) => d.selector === '.move-mark' && d.prop === p)?.value;
		expect(rule('position')).toBe('absolute');
		expect(rule('right')).toBeTruthy();
	});
});

describe('the podium button', () => {
	const projected: ProjectedRankings = { after_row: 4, rankings: now, moves: [] };
	const game = (over: Partial<Game>) => ({ phase: 'main_event', prologue_ranking_step: null, ...over }) as Game;
	const bar = (g: Game | null) =>
		html(TableTitleBar, { title: 'Row 3', gameId: '1', route: '/table/1', game: g, players, rankings: now, projected });

	it('is named Rankings and sits between the title and Help', () => {
		const out = bar(game({}));
		expect(out).toContain('aria-label="Rankings"');
		expect(out.indexOf('Row 3')).toBeLessThan(out.indexOf('aria-label="Rankings"'));
		expect(out.indexOf('aria-label="Rankings"')).toBeLessThan(out.indexOf('How to play'));
	});

	it("carries the blue dot, named in the button's own label, only while an update is unseen", () => {
		const lit = html(TableTitleBar, {
			title: 'Row 5',
			gameId: '1',
			route: '/table/1',
			game: game({}),
			players,
			rankings: now,
			projected,
			rankingsNew: true,
			latestRankingUpdate: 4,
		});
		expect(lit).toContain('aria-label="Rankings, new update"');
		expect(lit).toContain('data-tone="new"'); // the corner dot, drawn once
		const dark = bar(game({}));
		expect(dark).not.toContain('new update');
		expect(dark).not.toContain('data-tone="new"');
	});

	it('is absent, not disabled, in the lobby and before the game has loaded', () => {
		for (const g of [null, game({ phase: 'lobby' })]) {
			const out = bar(g);
			expect(out).not.toContain('aria-label="Rankings"');
			expect(out).not.toContain('disabled');
			expect(out).not.toContain('class="balance'); // and so no spacer: the title is centred as it was
		}
	});

	it('is there in every step of the Prologue, the closing included, and draws no dot there', () => {
		for (const g of [
			game({ phase: 'prologue', prologue_ranking_step: null }),
			game({ phase: 'prologue', prologue_ranking_step: 'closing' }),
		]) {
			const out = bar(g);
			expect(out).toContain('aria-label="Rankings"');
			expect(out).toContain('class="balance'); // the spacer that keeps the title centred
			expect(out).not.toContain('new update');
		}
	});

	it('is there from the Prologue on, with a spacer after Home that keeps the title centred', () => {
		for (const g of [game({ phase: 'prologue' }), game({}), game({ phase: 'shake_up' }), game({ phase: 'ended' })]) {
			const out = bar(g);
			expect(out).toContain('aria-label="Rankings"');
			expect(out.indexOf('Home')).toBeLessThan(out.indexOf('class="balance'));
			expect(out.indexOf('class="balance')).toBeLessThan(out.indexOf('Row 3'));
		}
		const css = declarations(styleOf(read('table', 'TableTitleBar.svelte')));
		const balance = (p: string) => css.find((d) => d.selector === '.balance' && d.prop === p)?.value;
		expect(balance('width')).toBe('var(--size-tap)');
	});

	it('shrinks only the spacer when the title is too long, and caps the title at the room the spacer leaves', () => {
		const css = declarations(styleOf(read('table', 'TableTitleBar.svelte')));
		const rule = (selector: string, p: string) => css.find((d) => d.selector === selector && d.prop === p)?.value;
		// No gap in the bar: the title's margins are the gap, so the podium and Help touch.
		expect(rule('.title-bar', 'gap')).toBeUndefined();
		// The title never shrinks (flex-shrink 0): any shrink draws the ellipsis while the spacer has room.
		expect(rule('.title', 'flex')).toBe('1 0 auto');
		// The spacer is the only item that shrinks, so it takes all of the overflow.
		expect(Number(rule('.balance', 'flex')?.split(/\s+/)[1])).toBeGreaterThan(0);
		// The bar has no side padding (the tap boxes run to the screen's edge), so `100%` is the whole
		// bar, and what these calcs subtract is exactly what the buttons and margins take.
		expect(rule('.title-bar', 'padding')).toBe('0');
		// The title's side margins are 4px (owner, 2026-12-11), so "Row 13 · Clandestinely Liaise" fits beside the podium at 375px.
		expect(rule('.title', 'margin')).toBe('0 var(--space-1)');
		// Once the spacer is gone, the title is capped at the room left: podium and Help are on the right.
		expect(rule('.title', 'max-width')).toBe('calc(100% - 2 * var(--size-tap) - 2 * var(--space-1))');
		expect(rule('.title-bar.with-podium .title', 'max-width')).toBe(
			'calc(100% - 3 * var(--size-tap) - 2 * var(--space-1))',
		);
	});

	it('is the same button for every seat: it takes the board, never a viewer', () => {
		const sheet = html(RankingsSheet, { players, rankings: now, projected, currentPlayerID: 2 });
		expect(sheet).toContain('aria-label="Rankings"');
	});
});

describe('the board does not move when the chips flip', () => {
	it("Now holds the After warning's room, hidden, so the bottom-anchored sheet keeps its height", () => {
		const css = declarations(styleOf(read('table', 'RankingsSheet.svelte')));
		expect(css.find((d) => d.selector === '.warning-room' && d.prop === 'visibility')?.value).toBe('hidden');
		const src = read('table', 'RankingsSheet.svelte');
		expect(src).toContain('class="warning-room" aria-hidden="true"');
	});
});

// ── The Prologue's sheet (owner, 2026-12-11; DECISIONS, "Prologue score updates") ─────────────────
// The sheet, opened (`open: true`, drawn through RetinueSheet), with the board PrologueView published.
describe("the Prologue's Rankings sheet", () => {
	const level = { power: 0, knowledge: 0, esteem: 0 };
	const live = (sealed: unknown[] = [], points?: Map<number, typeof level>) => ({
		ranked: { power: [1, 2, 3], knowledge: [2, 1, 3], esteem: [1, 2, 3] },
		points: points ?? new Map([1, 2, 3].map((id) => [id, level])),
		sealed,
	});
	const sheet = (over: Record<string, unknown> = {}) =>
		html(RankingsSheet, {
			players,
			rankings: [],
			projected: null,
			currentPlayerID: 1,
			open: true,
			prologue: { live: live(), scores: null },
			...over,
		});
	const projected: ProjectedRankings = { after_row: 4, rankings: now, moves: [] };

	it('is the live board with no Now/After chips and no warning, even if a projected board is at hand', () => {
		for (const out of [sheet(), sheet({ projected })]) {
			expect(out).toContain('class="track-board');
			expect(out).toContain('data-points="0"');
			expect(out).not.toMatch(/rankings-tabs|After row|>Now</);
			expect(out).not.toContain('This can change if anyone prepares');
			expect(out).not.toContain('warning-room');
		}
	});

	it('keeps the chips and the warning in the Main Event: the Prologue is the only place they go', () => {
		const out = html(RankingsSheet, { players, rankings: now, projected, currentPlayerID: 1, open: true });
		expect(out).toContain('rankings-tabs');
		expect(out).toContain('After row 4');
		expect(out).toContain('warning-room');
	});

	it("draws the real viewer's number in gold, whoever's copy the Play pane shows", () => {
		// The sheet takes currentPlayerID, the real viewer; it has no prop for a copied player.
		const own = (out: string) => [...out.matchAll(/class="chip-num[^"]*\bown\b[^"]*"/g)].length;
		expect(own(sheet({ currentPlayerID: 1 }))).toBe(3); // alice, on each of three tracks
		const asBob = sheet({ currentPlayerID: 2 });
		expect(own(asBob)).toBe(3);
		// Each piece is the text from its data-track-row to the next; bob's own are gold, alice's are not.
		const piece = (out: string, key: string) =>
			out.split('data-track-row="').find((p) => p.startsWith(`${key}"`)) ?? '';
		expect(piece(asBob, 'power:2').slice(0, piece(asBob, 'power:2').indexOf('</div></div>'))).toMatch(
			/chip-num[^"]*\bown\b/,
		);
		expect(piece(asBob, 'power:1')).not.toMatch(/^power:1"[\s\S]*?chip-num[^"]*\bown\b[\s\S]*?<\/div><\/div>/);
	});

	it("shows the viewer's own sealed peer on their box and everyone else's as a line, never on a box", () => {
		const sealed = [
			{ player_id: 1, card_id: 1, points: 17, track: 'esteem' },
			{ player_id: 2, card_id: 2, points: 26, track: null },
		];
		const out = sheet({ prologue: { live: live(sealed), scores: null } });
		expect(out.match(/class="sealed-own/g)).toHaveLength(1); // alice's, on her own box
		expect(out).toContain('aria-label="plus 17 when the round ends"');
		const lines = [...out.matchAll(/<li class="note sealed[^>]*>([\s\S]*?)<\/li>/g)];
		expect(lines).toHaveLength(1); // bob's, a public line
		expect(lines[0][1]).toContain('bob');
		expect(lines[0][1]).toContain('+26');
		expect(lines[0][1]).toContain('ANY');
	});

	it("never draws another player's sealed track, even if one reached the client", () => {
		// The server sends a peer's track only on the viewer's own row, and a copy changes nothing about
		// that. Were bob's ever present, alice's sheet must still show it only as the public line.
		const leaked = [{ player_id: 2, card_id: 2, points: 26, track: 'power' }];
		const out = sheet({ prologue: { live: live(leaked), scores: null } });
		expect(out).not.toContain('sealed-own');
		expect(out).not.toMatch(/plus 26/);
		expect(out).toMatch(/<li class="note sealed[^>]*>[\s\S]*?\+26[\s\S]*?ANY/);
		expect(out).not.toMatch(/<li class="note sealed[^>]*>[\s\S]*?POW/);
		// And for bob himself, it is his own, on his box.
		const asBob = sheet({ currentPlayerID: 2, prologue: { live: live(leaked), scores: null } });
		expect(asBob).toContain('aria-label="plus 26 when the round ends"');
	});

	it('draws no tie line while the rounds run', () => {
		expect(sheet()).not.toMatch(/Ties go|note tie|level/);
	});

	it("is the closing's final board once the closing has its scores: the numbers kept, one generic tie line", () => {
		const scores = (['power', 'knowledge', 'esteem'] as const).flatMap((track) =>
			[1, 2, 3].map((player_id) => ({ player_id, track, points: 5 })),
		);
		const out = sheet({ rankings: now, prologue: { live: null, scores } });
		expect(out).toContain('data-points="5"');
		expect(out.match(/class="note tie/g)).toHaveLength(1);
		expect(out).toContain('Ties go to whoever finished claiming first.');
		expect(out).not.toMatch(/rankings-tabs|warning-room/);
	});

	it('is the plain ladder before the view has published anything', () => {
		const out = sheet({ rankings: now, prologue: { live: null, scores: null } });
		expect(out).toContain('class="track-board');
		expect(out).not.toMatch(/data-points|chip-num/);
	});
});

// ── A track's heading opens the card of its plans (owner, 2026-12-14) ─────────────────────────────
// The card itself is peek/track.test.ts; here, that every board the sheet draws asks for it.
describe("the sheet's track headings", () => {
	const headings = (out: string) => out.match(/data-track-peek/g) ?? [];
	const open = { players, currentPlayerID: 1, open: true };

	it('press on every board: Now with no update ahead, Now with one ahead, and the Prologue', () => {
		const projected: ProjectedRankings = { after_row: 4, rankings: now, moves: [] };
		const level = { power: 0, knowledge: 0, esteem: 0 };
		const live = {
			ranked: { power: [1, 2, 3], knowledge: [2, 1, 3], esteem: [1, 2, 3] },
			points: new Map([1, 2, 3].map((id) => [id, level])),
			sealed: [],
		};
		const boards = [
			html(RankingsSheet, { ...open, rankings: now, projected: null }),
			html(RankingsSheet, { ...open, rankings: now, projected }),
			html(RankingsSheet, { ...open, rankings: [], projected: null, prologue: { live, scores: null } }),
			html(RankingsSheet, { ...open, rankings: now, projected: null, prologue: { live: null, scores: null } }),
		];
		for (const out of boards) expect(headings(out)).toHaveLength(3);
	});

	it("press on the After board too: the sheet's After board is drawn with the same headings", () => {
		const src = read('table', 'RankingsSheet.svelte');
		const boards = src.match(/<TrackBoard\b[^>]*>/g) ?? [];
		expect(boards.length).toBeGreaterThan(0);
		for (const b of boards) expect(b).toContain('plansPeek');
	});
});
