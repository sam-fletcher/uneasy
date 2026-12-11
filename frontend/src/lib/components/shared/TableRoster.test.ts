import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import TableRoster from './TableRoster.svelte';
import { declarations, styleOf } from './cssTestKit';
import type { Player } from '#lib/api/index.js';

/*
 * TableRoster's contract is what a seat SAYS — on screen and to a screen
 * reader (adr/LOBBY_AND_CHECKLIST_PLAN.md D3). Pictures carry its signals
 * (identity colour, the waiting clock), so the words that stand in for them
 * are the part worth pinning down. Rendered through
 * svelte/server like ChecklistRow.test.ts: no jsdom, and every assertion here
 * is about emitted markup rather than about clicks.
 */

function player(id: number, name: string, extra: Partial<Player> = {}): Player {
	return {
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		joined_at: '2026-08-16T00:00:00Z',
		is_facilitator: false,
		token_color: null,
		seat_order: id,
		...extra,
	};
}

// alice holds the facilitator flag on purpose: the roster must not say so
// anywhere (owner, 2026-08-16 — the app names the facilitator in the two
// sentences where the role has a consequence, and wears it as a title
// nowhere).
const alice = player(1, 'alice', { is_facilitator: true });
const bob = player(2, 'bob');

describe('TableRoster — the clock after a name', () => {
	it('groups each name and its clock in .seat-who, 4px apart, so the seat keeps its 8px gap for what follows', () => {
		const html = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1, waitingPlayerIDs: new Set([2]) },
		}).body;
		// One group per seat: the name and (when the game waits on them) the clock.
		expect(html.match(/class="seat-who/g)).toHaveLength(2);
		const decls = declarations(styleOf(readFileSync(join(__dirname, 'TableRoster.svelte'), 'utf8')));
		expect(decls).toContainEqual({ selector: '.seat-who', prop: 'gap', value: 'var(--space-1)' });
		expect(decls).toContainEqual({ selector: '.seat', prop: 'gap', value: 'var(--space-2)' });
	});
});

describe('TableRoster — seats', () => {
	it('reads "You" for the current player and the name for everyone else', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1 },
		});
		expect(body).toContain('You');
		expect(body).toContain('bob');
		// A roster you can't find yourself in is the finding this component
		// exists to fix — so your own name is never the label.
		expect(body).not.toContain('>alice<');
	});

	it('never names the facilitator role, on screen or to a screen reader', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 2, onSelect: () => {} },
		});
		expect(body).not.toContain('facilitator');
	});

	it('gives a plain row its state words visually-hidden, in reading order', () => {
		const { body } = render(TableRoster, {
			props: {
				players: [alice, bob],
				currentPlayerID: 1,
				waitingPlayerIDs: new Set([2]),
				members: [
					{ id: 1, display_name: 'alice', online: true },
					{ id: 2, display_name: 'bob', online: false },
				],
			},
		});
		expect(body).toContain('sr-state');
		expect(body).toContain(', online');
		expect(body).toContain(', offline, the game is waiting on them');
	});

	it('omits presence words entirely when no members are supplied', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1 },
		});
		// Without `members` every row would otherwise announce "offline".
		expect(body).not.toContain('offline');
		expect(body).not.toContain(', online');
	});
});

describe('TableRoster — tappable rows', () => {
	it('onSelect makes each seat a button labelled with the player', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1, onSelect: () => {} },
		});
		expect(body).toContain('<button');
		expect(body).toContain('aria-label="alice (you)"');
	});

	it('rowLabel replaces that label and is handed the state words', () => {
		// The closing stage's retinue tallies: the counts ride in `trailing`,
		// which is inside the button and therefore hidden by any label — so the
		// label has to restate them, without dropping the presence wording.
		const { body } = render(TableRoster, {
			props: {
				players: [bob],
				currentPlayerID: 1,
				waitingPlayerIDs: new Set([2]),
				onSelect: () => {},
				rowLabel: (p: Player, stateWords: string) => `View ${p.display_name}'s retinue — Peers 2${stateWords}`,
			},
		});
		expect(body).toContain(`aria-label="View bob's retinue — Peers 2, the game is waiting on them"`);
	});
});

describe('TableRoster — shapes and the waiting clock', () => {
	it("draws each seat's shape in place of a colour dot", () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1 },
		});
		// Seats 1 and 2: the diamond and the triangle, always in that order.
		expect(body).toContain('data-shape="diamond"');
		expect(body).toContain('data-shape="triangle"');
		// Exactly one shape per seat, and no stray colour-only mark beside it.
		expect(body.match(/class="player-shape/g)).toHaveLength(2);
		expect(body).not.toContain('seat-dot');
		expect(body).not.toMatch(/background[^;"]*seat-color/);
	});

	it('draws no pill: a seat has no border, fill, shadow or corner of its own', () => {
		// The old seat was a rounded, filled, bordered pill with a gold frame and
		// a glow. Read with comments stripped; only the rule beneath a seat may
		// be drawn, and the old .waiting and .mine looks must not come back.
		const style = styleOf(readFileSync(join(__dirname, 'TableRoster.svelte'), 'utf8'));
		const decls = declarations(style);
		const boxy = decls.filter(
			(d) =>
				/^(background|box-shadow|outline|border-radius)/.test(d.prop) ||
				(/^border/.test(d.prop) && d.prop !== 'border-bottom'),
		);
		expect(boxy).toEqual([]);
		expect(decls.filter((d) => /\.(waiting|mine)\b/.test(d.selector))).toEqual([]);
	});

	it('puts a bright-gold clock on you and a secondary one on others the game waits on', () => {
		const { body } = render(TableRoster, {
			props: {
				players: [alice, bob, player(3, 'cleo')],
				currentPlayerID: 1,
				waitingPlayerIDs: new Set([1, 2]),
			},
		});
		// One clock per waiting seat: alice (you) and bob, not cleo.
		expect(body.match(/class="clock-mark/g)).toHaveLength(2);
		expect(body).toContain('data-tone="you"');
		expect(body).toContain('data-tone="other"');
	});

	it('draws no clock when the game is waiting on no one in the list', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice, bob], currentPlayerID: 1 },
		});
		expect(body).not.toContain('clock-mark');
	});

	it('marks a tappable seat with an arrow, since it opens a sheet', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice], currentPlayerID: 1, onSelect: () => {} },
		});
		expect(body).toContain('data-kind="arrow"');
		expect(body).not.toContain('data-kind="caret"');
	});

	it('gives an inert seat no arrow: it opens nothing', () => {
		const { body } = render(TableRoster, {
			props: { players: [alice], currentPlayerID: 1 },
		});
		expect(body).not.toContain('row-mark');
	});
});
