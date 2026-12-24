import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import LobbyView from './phases/LobbyView.svelte';
import ShakeUpView from './phases/ShakeUpView.svelte';
import EndedView from './phases/EndedView.svelte';
import EndgameVotePanel from './EndgameVotePanel.svelte';
import HelpButton from './HelpButton.svelte';
import { declarations, styleOf } from './shared/cssTestKit';
import type { Game, Player, Ranking } from '#lib/api/index.js';
import { text } from '#lib/testing/html.js';

/*
 * The lobby, the Shake-Up, the ending vote and the ended screen. What a player
 * sees is checked by what the components emit (rendered through svelte/server,
 * as the other component tests are: no DOM, so nothing that waits on onMount's
 * fetch is reachable here, and the specs in tests/e2e/ read the live screens).
 * The rules that live only in a stylesheet are checked in the stylesheet, read
 * with comments stripped so prose that names a property can't fail or hide
 * anything.
 */

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;
/** Rendered text, with Svelte's hydration comments and the whitespace folded away. */

// ── fixtures ────────────────────────────────────────────────────────────────

function player(id: number, name: string, extra: Partial<Player> = {}): Player {
	return {
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: '2026-11-12T00:00:00Z',
		is_facilitator: false,
		token_color: null,
		seat_order: id,
		...extra,
	};
}
/** Server rendering still runs onDestroy, which these two components use to drop
 *  their window listeners; the suite has no window, so give it an empty one. */
function withWindowStub() {
	beforeAll(() => {
		vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
	});
	afterAll(() => {
		vi.unstubAllGlobals();
	});
}

const alice = player(1, 'alice', { is_facilitator: true });
const bob = player(2, 'bob');
const carol = player(3, 'carol');

function game(over: Partial<Game> = {}): Game {
	return {
		id: 1,
		join_code: 'ABC123',
		created_at: '',
		facilitator_id: 1,
		phase: 'lobby',
		current_row: 0,
		focus_player_id: null,
		ending_mode: null,
		ending_vote_open: false,
		dummy_token_mode: 'static',
		prologue_ranking_step: null,
		shake_up_category: null,
		shake_up_step: null,
		throne_established: false,
		...over,
	};
}

// ── the ended screen ────────────────────────────────────────────────────────

describe('EndedView', () => {
	const rankings = [
		// Power: alice 2, a dummy holds 1, carol 3. The dummy is nobody: its rank is
		// left empty and nothing is renumbered.
		{ id: 1, game_id: 1, player_id: null, category: 'power', rank: 1 },
		{ id: 2, game_id: 1, player_id: 1, category: 'power', rank: 2 },
		{ id: 3, game_id: 1, player_id: 3, category: 'power', rank: 3 },
		{ id: 4, game_id: 1, player_id: 2, category: 'knowledge', rank: 3 },
		{ id: 5, game_id: 1, player_id: 1, category: 'knowledge', rank: 2 },
		{ id: 6, game_id: 1, player_id: 2, category: 'esteem', rank: 2 },
	] as Ranking[];
	const props = (over: Record<string, unknown> = {}) => ({
		rankings,
		players: [alice, bob, carol],
		assets: [],
		laws: [],
		rumors: [],
		currentPlayerID: 1,
		onOpenRetinue: () => {},
		onOpenLaws: () => {},
		onOpenRumors: () => {},
		...over,
	});
	const body = html(EndedView, props());

	it('draws no heading of its own: "Final standings" is the table page\'s', () => {
		expect(body).not.toMatch(/<h[1-6]/);
		expect(text(body)).not.toContain('Game Over');
		expect(text(body)).not.toContain('Final Rankings');
		expect(text(body)).toContain('The public record is sealed. Thank you for playing.');
	});

	it("is the closing's recap: the board, a row per player, and Laws and Rumors", () => {
		expect(body).toContain('aria-label="How the table stands"');
		for (const p of [alice, bob, carol]) {
			expect(body, `${p.display_name}'s retinue row`).toMatch(
				new RegExp(`aria-label="View ${p.id === 1 ? 'your' : p.display_name + "'s"} retinue`),
			);
		}
		expect(text(body)).toContain('Laws');
		expect(text(body)).toContain('Rumors');
	});

	it("leaves the dummy's rank empty and renumbers nobody", () => {
		// The board has a row per rank 1..5 in each track, announced as "rank N". A
		// player sits on the row of their real rank: alice is 2nd in Power (a dummy holds
		// 1st), so a renumbering that closed the gap would put her on rank 1.
		const rowOf = (track: string, rank: number) => {
			const column =
				body
					.split('<section class="column')
					.find((c) => c.includes(`aria-label="${track}"`))
					?.split('</section>')[0] ?? '';
			const row = column.split('<div class="rank-row').find((r) => r.includes(`>rank ${rank}`)) ?? '';
			expect(row, `${track} has a row for rank ${rank}`).not.toBe('');
			return row
				.replace(/^[^>]*>/, '')
				.replace(/<[^>]+>/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();
		};
		expect(rowOf('Power', 1)).toBe('rank 1, unclaimed');
		expect(rowOf('Power', 2)).toContain('alice');
		expect(rowOf('Power', 3)).toContain('carol');
		expect(rowOf('Knowledge', 2)).toContain('alice');
		expect(rowOf('Knowledge', 3)).toContain('bob');
		expect(rowOf('Esteem', 2)).toContain('bob');
		// Nobody is printed on rank 1 in any track, and nothing past a track's last player is filled.
		for (const track of ['Power', 'Knowledge', 'Esteem']) {
			expect(rowOf(track, 1), `${track} rank 1`).not.toMatch(/alice|bob|carol/);
			expect(rowOf(track, 5), `${track} rank 5`).not.toMatch(/alice|bob|carol/);
		}
	});

	it('shows the closing words with no standings when no rankings exist', () => {
		const empty = html(EndedView, props({ rankings: [], players: [alice] }));
		expect(text(empty)).toContain('The public record is sealed.');
		expect(empty).not.toContain('How the table stands');
	});
});

// ── the ending vote ─────────────────────────────────────────────────────────

describe('EndgameVotePanel', () => {
	withWindowStub();
	let body = '';
	beforeAll(() => {
		body = html(EndgameVotePanel, {
			gameID: 1,
			players: [alice, bob, carol],
			currentPlayerID: 2,
			facilitatorID: 1,
		});
	});

	it('offers the two endings as chips, neither picked until a vote exists', () => {
		const chips = [...body.matchAll(/<button[^>]*class="[^"]*\bchip\b[^"]*"[^>]*>/g)].map((m) => m[0]);
		expect(chips).toHaveLength(2);
		for (const chip of chips) {
			expect(chip).toContain('aria-pressed="false"');
			expect(chip).not.toContain('selected');
		}
		expect(text(body)).toContain('Smooth Landing');
		expect(text(body)).toContain('Explosive Finale');
	});

	it('ties each chip to the words that say what its ending does', () => {
		for (const mode of ['smooth_landing', 'explosive_finale']) {
			expect(body).toContain(`aria-describedby="mode-text-${mode}"`);
			expect(body).toContain(`id="mode-text-${mode}"`);
		}
	});

	it('states the tally and the tie-break up front, in plain words', () => {
		expect(text(body)).toContain('0 of 3 votes in.');
		// Prettier wraps the sentence across lines in the source, which HTML renders as one space.
		expect(body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ')).toMatch(
			/If the vote ties, <span class="player-name"[^>]*>alice<\/span>'s side wins/,
		);
		// The facilitator is a <PlayerName> span, which `text` sets off with spaces: close the gap before 's.
		expect(text(body).replace(" 's side", "'s side")).toContain(
			"If the vote ties, alice's side wins: ties go to the facilitator.",
		);
	});

	it('keeps only the tally in the live region, not the rules after it', () => {
		// Every vote changes the tally; re-announcing the tie-break each time would be noise.
		const live = [...body.matchAll(/<[^>]*role="status"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => text(m[1]));
		expect(live).toEqual(['0 of 3 votes in.']);
	});

	it("says nothing the step's heading and who-line already say", () => {
		// The heading is "How will the game end?" and the who-line names who still
		// owes a vote; neither is repeated here.
		expect(body).not.toMatch(/<h[1-6]/);
		expect(text(body)).not.toContain('How does the game end?');
		expect(text(body)).not.toContain('Still waiting on');
		expect(text(body)).not.toContain('Yours is one of the ones missing');
	});
});

// ── the Shake-Up ────────────────────────────────────────────────────────────

describe('ShakeUpView', () => {
	withWindowStub();
	const rankings = [
		{ id: 1, game_id: 1, player_id: 1, category: 'knowledge', rank: 1 },
		{ id: 2, game_id: 1, player_id: 2, category: 'knowledge', rank: 2 },
	] as Ranking[];
	// The snapshot the table would have fetched: the choice screen's TOKENS FOR rows wait for one.
	const snapshot = (g: Game) =>
		({
			phase: 'shake_up',
			shake_up_category: g.shake_up_category,
			shake_up_step: g.shake_up_step,
			tokens: [
				{ id: 1, shake_up_tokens: 0, act_tokens: 0 },
				{ id: 2, shake_up_tokens: 1, act_tokens: 1 },
			],
			options: [],
		}) as never;
	const props = (g: Game) => ({
		gameID: '1',
		game: g,
		players: [alice, bob],
		assets: [],
		rankings,
		currentPlayerID: 1,
		snapshot: snapshot(g),
		activeRoll: null,
		activeRollDice: [],
		activeRollParticipants: [],
		waitingOn: { waitees: [] },
	});
	let mid = '';
	let first = '';
	beforeAll(() => {
		mid = html(ShakeUpView, props(game({ phase: 'shake_up', shake_up_category: 'knowledge', shake_up_step: 2 })));
		first = html(ShakeUpView, props(game({ phase: 'shake_up', shake_up_category: 'esteem', shake_up_step: 1 })));
	});

	it('marks the act in play, and only that one; a finished act carries a tick', () => {
		const acts = mid
			.slice(mid.indexOf('class="act-tracker'))
			.split('<li')
			.slice(1, 4)
			.map((li) => li.split('</li>')[0]);
		const current = acts.filter((a) => a.includes('aria-current="step"'));
		expect(current).toHaveLength(1);
		expect(current[0]).toContain('Knowledge');
		// Esteem is behind it and carries the tick; Power is ahead and does not.
		expect(acts[0]).toContain('aria-label="done"');
		expect(acts[1]).not.toContain('aria-label="done"');
		expect(acts[2]).not.toContain('aria-label="done"');
		expect(acts.filter((a) => a.includes('done"'))).toHaveLength(1);
	});

	it('names no step on the track, and has no heading or token count of its own', () => {
		for (const out of [mid, first]) {
			expect(out).not.toMatch(/<h[12]/);
			expect(text(out)).not.toMatch(/Spending|Rolling/);
			expect(text(out)).not.toContain('Your tokens');
			expect(text(out)).not.toContain('Open spend');
			expect(text(out)).not.toContain('Announce a spend');
		}
	});

	it('says nothing of status in the Shake-Up screens: the turn order is in rank words', () => {
		for (const out of [mid, first]) {
			expect(text(out)).not.toMatch(/status/i);
		}
	});

	// Round 21 (2026-12-03), and one explainer since 2026-12-04: the act track, then About the Shake-Up
	// (shut, its What can happen? tabs inside it), then the tokens, then the step.
	it('is ordered by its decision: the track, About, the tokens, then the step', () => {
		const at = (out: string, needle: string) => {
			const i = text(out).indexOf(needle);
			expect(i, `${needle} is drawn`).toBeGreaterThan(-1);
			return i;
		};
		for (const [out, step, tokens] of [
			[mid, 'Waiting for the next move', 'Tokens for'],
			[first, 'Each distinct die face', 'Token pools'],
		] as const) {
			const order = [out.indexOf('class="act-tracker'), out.indexOf('About the Shake-Up'), out.indexOf(tokens)];
			expect(
				order.every((i) => i > -1),
				'all drawn',
			).toBe(true);
			expect([...order].sort((x, y) => x - y)).toEqual(order);
			expect(at(out, tokens)).toBeLessThan(at(out, step));
		}
	});

	it('opens its one explainer shut, even in the first act', () => {
		for (const out of [mid, first]) {
			expect(out).toContain('About the Shake-Up');
			expect(out).not.toContain('This is the finale.');
			expect(out.match(/aria-expanded="false"/g)).toHaveLength(1);
			expect(out).not.toContain('aria-expanded="true"');
		}
	});

	it("draws the rolling step's token pools as the shared roster, in turn order, with no chips", () => {
		expect(first).toContain('class="table-roster');
		expect(first).not.toContain('roller-chip');
		expect(text(first)).toContain('Token pools');
	});

	it("draws the spending step's tokens as pips for the act, not a roster of counts", () => {
		expect(mid).not.toContain('class="table-roster');
		expect(text(mid)).toContain('Tokens for');
		expect(mid).toContain('class="pip-rows');
	});
});

// ── the lobby ───────────────────────────────────────────────────────────────

describe('LobbyView', () => {
	const props = (players: Player[], me: number, facilitator: boolean) => ({
		gameID: '1',
		game: game(),
		players,
		members: [],
		currentPlayerID: me,
		waitingPlayerIDs: new Set<number>(),
		isFacilitator: facilitator,
		vapidPublicKey: '',
		tonesSetCount: 0,
		onOpenTones: () => {},
		onOpenHelp: () => {},
	});

	it('gives the host a Start Prologue button that waits for a second player', () => {
		const alone = html(LobbyView, props([alice], 1, true));
		expect(alone).toMatch(/<button[^>]*class="[^"]*action-btn primary[^"]*"[^>]*disabled/);
		expect(text(alone)).toContain('You can start the Prologue once at least one more player has joined.');

		const two = html(LobbyView, props([alice, bob], 1, true));
		expect(two).not.toMatch(/action-btn primary[^>]*disabled/);
		expect(text(two)).toContain('Once the Prologue starts no one else can join, so make sure everyone is here.');
		expect(text(two)).not.toContain('once one more player has joined');
	});

	it('gives a guest the one sentence and no button to press', () => {
		const guest = html(LobbyView, props([alice, bob], 2, false));
		expect(text(guest)).toContain('No one can join once it starts, so chase up anyone missing.');
		expect(guest).not.toContain('Start Prologue');
	});

	it('draws no heading of its own: the page draws the one heading and the who-line', () => {
		for (const [players, me, host] of [
			[[alice], 1, true],
			[[alice, bob], 1, true],
			[[alice, bob], 2, false],
		] as const) {
			const out = html(LobbyView, props([...players], me, host));
			expect(out).not.toMatch(/<h2/);
			expect(text(out)).not.toContain('Is everyone here?');
			expect(text(out)).not.toContain("You're seated");
		}
	});

	it('labels the table and the optional things as small labels, not headings of their own', () => {
		const out = html(LobbyView, props([alice, bob], 1, true));
		expect(out).toMatch(/<h3 class="sub-heading[^"]*"[^>]*>The table<\/h3>/);
		expect(out).toMatch(/<h3 class="sub-heading[^"]*"[^>]*>While you wait<\/h3>/);
	});

	it('points at the Help panel with an arrow row and the "?", in main text, not an inline disclosure', () => {
		const out = html(LobbyView, props([alice, bob], 2, false));
		// Cut out the one row: its button, from opening to closing tag.
		const start = out.indexOf('Skim the basic rules');
		expect(start).toBeGreaterThan(-1);
		const row = out.slice(out.lastIndexOf('<button', start), out.indexOf('</button>', start));
		expect(row).toMatch(/class="row-glyph[^"]* help"/); // the deep-gold "?"
		expect(row).toContain('data-kind="arrow"'); // › opens a panel elsewhere
		expect(row).not.toContain('data-kind="caret"');
		// The row's title takes no tone: a tone colours a title, and this row has none.
		expect(out.slice(out.lastIndexOf('<section', start), start)).toContain('data-tone="default"');
		expect(out).not.toMatch(/data-tone="(primary|blocker)"/);
		expect(out).not.toContain('lobby-primer-body');
		expect(out).not.toContain('class="help"'); // no HelpContent inline
		expect(text(out)).toContain('Also under the ? at the top right.');
	});

	// The invite button's class, cut from the rendered button that says "Invite friends".
	const inviteClass = (out: string) => {
		const at = out.indexOf('Invite friends');
		if (at < 0) return null;
		const tag = out.slice(out.lastIndexOf('<button', at), at);
		return tag.match(/class="([^"]*)"/)?.[1] ?? '';
	};

	it("fills Invite while it is the host's next move, and outlines it once Start is", () => {
		// Alone: Invite is filled; Start is greyed above it. Start comes first whoever is seated.
		const alone = html(LobbyView, props([alice], 1, true));
		expect(inviteClass(alone)).toMatch(/\bprimary\b/);
		expect(alone.indexOf('Start Prologue')).toBeLessThan(alone.indexOf('Invite friends'));

		// Someone has joined: Start is the filled one, Invite the gold outline after it.
		const two = html(LobbyView, props([alice, bob], 1, true));
		expect(inviteClass(two)).toMatch(/\bsecondary\b/);
		expect(inviteClass(two)).not.toMatch(/\bprimary\b/);
		expect(two.indexOf('Start Prologue')).toBeLessThan(two.indexOf('Invite friends'));

		// A guest may invite too, but it's never their move, so it's the outline.
		const guest = html(LobbyView, props([alice, bob], 2, false));
		expect(inviteClass(guest)).toMatch(/\bsecondary\b/);
		expect(guest).not.toMatch(/action-btn primary/);
	});

	it('gives the code as a line for reading aloud while a seat is free, and drops both once the table is full', () => {
		const open = html(LobbyView, props([alice, bob], 1, true));
		expect(text(open)).toContain('Or tell them the code ABC123');
		expect(text(open)).toContain('2 seated · room for 3 more');
		// The roster is the people seated, nothing else: the dashed chair is gone.
		expect(open).not.toContain('invite-chair');

		const five = [alice, bob, carol, player(4, 'dave'), player(5, 'erin')];
		for (const [me, host] of [
			[1, true],
			[2, false],
		] as const) {
			const full = html(LobbyView, props(five, me, host));
			expect(full).not.toContain('Invite friends');
			expect(full).not.toContain('ABC123');
			expect(text(full)).toContain('5 seated · table full');
		}
	});

	it('lists the three optional things to do while waiting', () => {
		const body = text(html(LobbyView, props([alice, bob], 2, false)));
		expect(body).toContain('Skim the basic rules');
		expect(body).toContain('Adjust the tone of the game');
	});
});

// ── the rules, read off the stylesheets ─────────────────────────────────────

const FILES = {
	'phases/LobbyView.svelte': ['.verdict', '.lobby-table', '.while-you-wait', '.phase-view'],
	'phases/ShakeUpView.svelte': ['.shake-up', '.step', '.tokens-panel', '.announce-form', '.act-tracker'],
	'phases/EndedView.svelte': ['.phase-view'],
	'EndgameVotePanel.svelte': ['.endgame-vote', '.modes', '.mode', '.standing'],
};

describe('the four screens, as styled', () => {
	for (const [file, groups] of Object.entries(FILES)) {
		const source = read(file);
		const css = styleOf(source);
		const decls = declarations(css);

		it(`${file} carries no retired token, no opacity and no migration marker`, () => {
			for (const retired of [
				'--color-chip-',
				'--color-surface-active',
				'--color-surface-sunken',
				'--color-border-warm-strong',
				'--color-border-strong',
				'--color-accent-bright',
				'--color-text-muted',
				'violet',
			]) {
				expect(css, `${retired} is retired`).not.toContain(retired);
			}
			expect(
				decls.filter((d) => d.prop === 'opacity'),
				'greyed out is never faded',
			).toEqual([]);
			expect(source.split('\n')[0], 'the marker is gone').not.toContain('tokens: not migrated');
		});

		it(`${file}: no group is drawn with an outline or a fill`, () => {
			for (const sel of groups) {
				const own = decls.filter((d) =>
					d.selector
						.split(',')
						.map((s) => s.trim())
						.includes(sel),
				);
				const boxy = own.filter(
					(d) =>
						/^(background|border|border-radius|box-shadow)(-color)?$/.test(d.prop) &&
						!(d.prop === 'background' && d.value === 'none'),
				);
				expect(boxy, `${sel} has an outline or a fill`).toEqual([]);
			}
		});
	}

	it('a picked marginalia to tear is a bright gold border and a tick, with no fill', () => {
		const decls = declarations(styleOf(read('phases/ShakeUpView.svelte')));
		const picked = decls.filter((d) => d.selector === '.su-note.picked');
		expect(picked.find((d) => d.prop === 'border-color')?.value).toBe('var(--color-you)');
		expect(picked.find((d) => d.prop === 'box-shadow')?.value).toContain('--color-you');
		expect(picked.filter((d) => d.prop.startsWith('background'))).toEqual([]);
	});

	it('the sub-heading is one shared recipe, 12px uppercase deep gold, not redeclared per view', () => {
		const recipe = declarations(read('shared/subHeading.css')).filter((d) => d.selector === '.sub-heading');
		const prop = (name: string) => recipe.find((d) => d.prop === name)?.value;
		expect(prop('font-size')).toBe('var(--text-label)');
		expect(prop('text-transform')).toBe('uppercase');
		expect(prop('color')).toBe('var(--color-text-gold)');
		for (const file of ['phases/LobbyView.svelte', 'phases/ShakeUpView.svelte']) {
			const source = read(file);
			expect(source, `${file} imports the recipe`).toContain('shared/subHeading.css');
			expect(
				declarations(styleOf(source)).filter((d) => d.selector === '.sub-heading'),
				`${file} redeclares .sub-heading`,
			).toEqual([]);
		}
	});

	it("none of the four draws an 18px heading: the screen has the page's one", () => {
		for (const file of Object.keys(FILES)) {
			const decls = declarations(styleOf(read(file)));
			const big = decls.filter((d) => d.prop === 'font-size' && d.value.includes('--text-heading'));
			expect(big, `${file} sets a heading-size line`).toEqual([]);
		}
	});

	// The screen gutter (docs/style/layout-widths.md "Layout widths", owner 2026-12-09): every screen of
	// the play column sits 8px from the sides, the Main Event and the four phases the page
	// heads alike, and so do the title bar, the player chips and the ping row above them. The
	// heading and each view's content share that one left edge. Each names --layout-gutter, so
	// the trial's outcome is a one-line change in app.css.
	it('the gutter token is 8px', () => {
		const app = declarations(readFileSync(join(__dirname, '../../app.css'), 'utf8'));
		expect(app.find((d) => d.prop === '--layout-gutter')?.value).toBe('var(--space-2)');
	});

	it('every screen of the table page, its bars and its Public Record pad their sides by the gutter', () => {
		const page = readFileSync(join(__dirname, '../../routes/table/[id]/+page.svelte'), 'utf8');
		const heading = declarations(styleOf(page)).filter((d) => d.selector === '.phase-heading' && d.prop === 'padding');
		expect(heading.map((d) => d.value)).toEqual(['var(--space-4) var(--layout-gutter) 0']);
		const lists = declarations(styleOf(page)).filter((d) => d.selector === '.record-list' && d.prop === 'padding');
		expect(
			lists.map((d) => d.value),
			'the Laws and Rumors list pads its sides by the gutter',
		).toEqual(['0 var(--layout-gutter) var(--space-3)']);
		// No padding above: each list starts with its 44px heading (RecordHeading), the height the Events list
		// starts with, so the heading doesn't jump as you switch tabs.
		// ...and nothing inside it adds to that: the list used to pad 8px more to match the Events list's old 16.
		const lawsRumors = declarations(styleOf(read('LawsRumors.svelte'))).filter(
			(d) => d.selector === '.laws-rumors' && /^padding/.test(d.prop),
		);
		expect(lawsRumors, 'LawsRumors adds no side padding of its own').toEqual([]);
		expect(page, 'the Prologue modifier became the default').not.toContain('phase-heading.prologue');
		for (const [file, sel, want] of [
			['phases/LobbyView.svelte', '.phase-view', /^var\(--space-5\) var\(--layout-gutter\) var\(--space-4\)$/],
			['phases/ShakeUpView.svelte', '.shake-up', /^var\(--space-5\) var\(--layout-gutter\) var\(--space-4\)$/],
			['phases/EndedView.svelte', '.phase-view', /^var\(--space-5\) var\(--layout-gutter\) var\(--space-4\)$/],
			['phases/PrologueView.svelte', '.prologue-view', /^var\(--space-3\) var\(--layout-gutter\) var\(--space-4\)$/],
			['phases/MainEventView.svelte', '.scene-panel', /^var\(--space-2\) var\(--layout-gutter\) 0$/],
			['table/PlayerRow.svelte', '.players', /^var\(--space-1\) var\(--layout-gutter\) var\(--space-3\)$/],
			['PublicRecord.svelte', '.row-list', /^0 var\(--layout-gutter\) var\(--space-4\)$/],
			['shared/WatcherPingRow.svelte', '.ping-line', /^0 var\(--layout-gutter\)$/],
		] as const) {
			const pad = declarations(styleOf(read(file))).find((d) => d.selector === sel && d.prop === 'padding');
			expect(pad?.value, `${file} pads its sides by the gutter`).toMatch(want);
		}
	});

	// The title bar's icons sit at the gutter too (owner, 2026-12-11): the bar has no side padding,
	// each 44px tap box runs to the screen's edge, and the icon is pinned the gutter in. Home and
	// the title bar's Help (the `atEdge` button); the site header's and the home page's Help keep
	// the icon centred in a box inside their own padding.
	it("the title bar's Home and Help icons sit at the gutter, in tap boxes that run to the screen's edge", () => {
		const bar = declarations(styleOf(read('table/TableTitleBar.svelte')));
		const rule = (sel: string, prop: string) => bar.find((d) => d.selector === sel && d.prop === prop)?.value;
		expect(rule('.title-bar', 'padding'), 'the bar has no side padding').toBe('0');
		expect(rule('.home', 'padding-left')).toBe('var(--layout-gutter)');
		expect(rule('.home', 'justify-content')).toBe('flex-start');
		expect(rule('.home', 'box-sizing'), 'the padding must not widen the 44px box').toBe('border-box');
		expect(rule('.home', 'width')).toBe('var(--size-tap)');
		const help = declarations(styleOf(read('HelpButton.svelte')));
		const edge = (prop: string) => help.find((d) => d.selector === '.help-button.at-edge' && d.prop === prop)?.value;
		expect(edge('padding-right')).toBe('var(--layout-gutter)');
		expect(edge('justify-content')).toBe('flex-end');
		expect(edge('box-sizing')).toBe('border-box');
		// The boxes run to the screen's edge, so the focus ring is drawn inside them: outside it would be clipped.
		expect(rule('.home:focus-visible', 'outline-offset')).toBe('-2px');
		expect(
			help.find((d) => d.selector === '.help-button.at-edge:focus-visible' && d.prop === 'outline-offset')?.value,
		).toBe('-2px');
		expect(read('table/TableTitleBar.svelte')).toMatch(/<HelpButton [^>]*\batEdge\b/);
	});

	it("the pin is Help's alone to the title bar: the site header's and the home page's keep it centred", () => {
		const centred = html(HelpButton);
		expect(centred).not.toContain('at-edge');
		const pinned = html(HelpButton, { atEdge: true });
		expect(pinned).toContain('at-edge');
		for (const file of ['../../routes/+layout.svelte', '../../routes/+page.svelte']) {
			expect(read(file), `${file} leaves Help centred`).toMatch(/<HelpButton \/>/);
		}
		const help = declarations(styleOf(read('HelpButton.svelte')));
		// the base rule still centres the icon
		expect(help.find((d) => d.selector === '.help-button' && d.prop === 'justify-content')?.value).toBe('center');
	});
});
