import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AssetCardSelectable from './AssetCardSelectable.svelte';
import CardPicker from './plans/CardPicker.svelte';
import SceneSetupForm from './SceneSetupForm.svelte';
import { SECRET_COUNTS_KEY } from '#lib/secretCountsContext.js';
import { SCREEN_PLAYER_KEY } from '#lib/screenPlayerContext.js';
import { playerColor } from '#lib/playerColor.js';
import type { Asset, Marginalium, Player } from '#lib/api/index.js';

/*
 * The three asset-card modes (DECISIONS / the 2026-12-02 ruling), rendered through
 * svelte/server as the other component tests are:
 *   1. The at-risk red (the count and the caret) draws only on the screen player's
 *      own card, in every picker: a card's owner is compared with the viewer, and a
 *      plan picker reads the screen player from its plan root (a watcher's copy: the
 *      copied player).
 *   2. A card already committed in leverage mode (the dice roll) shows the locked
 *      leverage chip and drops the orange die beside it; an uncommitted card keeps
 *      its die on the chip.
 *   3. The scene setup's Where picker draws the secret eyes like every other card.
 */

// ── fixtures ────────────────────────────────────────────────────────────────

function asset(id: number, owner_id: number, over: Partial<Asset> = {}, notes: string[] = ['a note']): Asset {
	const marginalia: Marginalium[] = notes.map((t, i) => ({
		id: id * 10 + i,
		asset_id: id,
		position: i + 1,
		text: t,
		is_torn: false,
		torn_at: null,
		torn_by_id: null,
		title: null,
	}));
	return {
		id,
		game_id: 1,
		owner_id,
		creator_id: owner_id,
		asset_type: 'holding',
		name: `Asset ${id}`,
		is_main_character: false,
		is_leveraged: false,
		is_destroyed: false,
		created_at: '',
		destroyed_at: null,
		linked_card_suit: null,
		linked_card_value: null,
		marginalia,
		secret_count: 0,
		...over,
	};
}

// One intact note and a free slot: one break could destroy it (isNeedlesslyAtRisk).
const atRisk = (id: number, owner_id: number, over: Partial<Asset> = {}) => asset(id, owner_id, over, ['a note']);
// Three intact notes: nothing to fear from one break.
const healthy = (id: number, owner_id: number) => asset(id, owner_id, {}, ['a', 'b', 'c']);

const players = [
	{ id: 1, display_name: 'otto', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'wren', seat_order: 2, token_color: null },
] as unknown as Player[];

const colorOf = (owner_id: number | null) => playerColor(players.find((p) => p.id === owner_id));

const card = (props: Record<string, unknown>) =>
	render(AssetCardSelectable, { props: { ownerColor: colorOf(1), ...props } as never }).body;

/** A class token on any element: Svelte appends a scoped hash to every class, so match the word, not the attribute. */
const hasClass = (body: string, name: string) => new RegExp('class="[^"]*\\b' + name + '\\b[^"]*"').test(body);

/** The red is the `at-risk` class: the count and the caret each carry it. */
const redMarks = (body: string) => body.match(/\bat-risk\b/g)?.length ?? 0;

// ── 1. at-risk red: the screen player's own cards only ──────────────────────

describe('the at-risk red follows ownership', () => {
	it("draws the red on the viewer's own at-risk card", () => {
		expect(redMarks(card({ asset: atRisk(1, 1), viewerID: 1 }))).toBeGreaterThan(0);
	});

	it("draws no red on someone else's at-risk card", () => {
		expect(redMarks(card({ asset: atRisk(1, 2), viewerID: 1 }))).toBe(0);
	});

	it('draws no red when no viewer is passed (every caller passes one)', () => {
		expect(redMarks(card({ asset: atRisk(1, 1) }))).toBe(0);
	});

	it("draws no red on the viewer's own card that is not at risk", () => {
		expect(redMarks(card({ asset: healthy(1, 1), viewerID: 1 }))).toBe(0);
	});

	it("atRiskMark off still turns the red off on the viewer's own card", () => {
		expect(redMarks(card({ asset: atRisk(1, 1), viewerID: 1, atRiskMark: false }))).toBe(0);
	});
});

describe('the at-risk red in a picker', () => {
	const items = [atRisk(1, 1), atRisk(2, 2)];
	const picker = (props: Record<string, unknown> = {}, context?: Map<symbol, unknown>) =>
		render(CardPicker, {
			props: {
				label: 'Pick a peer',
				items,
				players,
				selected: null,
				onSelect: () => {},
				...props,
			} as never,
			...(context ? { context } : {}),
		}).body;

	it("draws the red on the picker's own card and not on another player's, given the viewer", () => {
		// Two at-risk cards: the count and the caret of one card each carry the red, so
		// one card's red is two marks. Only the viewer's card (asset 1) draws any.
		expect(redMarks(picker({ viewerID: 1 }))).toBe(2);
	});

	it("takes the screen player from the plan root when no viewer is passed (a watcher's copy draws the copied player's)", () => {
		// The context is the copied player: their card is red, the watcher's own is not.
		const body = picker({}, new Map([[SCREEN_PLAYER_KEY, () => 2]]));
		expect(redMarks(body)).toBe(2);
		expect(body).toMatch(/Asset 2/);
	});

	it('draws no red in a picker with no screen player and no viewer', () => {
		expect(redMarks(picker())).toBe(0);
	});
});

describe("the scene setup's Where picker", () => {
	const holding = (id: number, owner_id: number, over: Partial<Asset> = {}) =>
		asset(id, owner_id, { asset_type: 'holding', ...over }, []);
	// Both holdings are at risk (no notes), so the red's ownership is what decides it.
	const assets = [holding(1, 1, { name: 'Ravi Holdfast', secret_count: 2 }), holding(2, 2, { name: 'Sol Keep' })];

	const where = (context: Map<symbol, unknown>) =>
		render(SceneSetupForm, {
			props: {
				gameID: 1,
				assets,
				players,
				currentPlayerID: 1,
				prompt: 'Set a scene.',
				onSceneStarted: () => {},
			} as never,
			context,
		}).body;

	it("draws the red on the focus player's own holding only", () => {
		expect(redMarks(where(new Map()))).toBe(2);
	});

	it('draws the secret eyes on a holding with secrets: the open eye for the ones the viewer reads, the struck eye for the rest', () => {
		const body = where(new Map([[SECRET_COUNTS_KEY, { known: (id: number) => (id === 1 ? 1 : 0) }]]));
		expect(hasClass(body, 'sec-badge known')).toBe(true);
		expect(hasClass(body, 'sec-badge hidden')).toBe(true);
	});
});

// ── 2. leverage: a committed card shows the chip, not the die beside it ─────

describe('a card in leverage mode (the dice roll)', () => {
	const lev = (over: Partial<Asset>, props: Record<string, unknown> = {}) =>
		card({ asset: asset(5, 1, over), leverageMode: true, viewerID: 1, ...props });

	it('a card already committed shows the locked chip, filled, and no orange die beside it', () => {
		const body = lev({ is_leveraged: true });
		expect(body).toContain('aria-pressed="true"');
		expect(hasClass(body, 'lev-die')).toBe(false);
	});

	it('an uncommitted card keeps its die, on the outlined chip', () => {
		const body = lev({ is_leveraged: false });
		expect(body).toContain('aria-pressed="false"');
		expect(body).toContain('aria-label="Leverage this asset for +1 die"');
		expect(hasClass(body, 'lev-die')).toBe(false);
	});

	it('outside leverage mode a leveraged card still shows its orange die', () => {
		const body = card({ asset: asset(5, 1, { is_leveraged: true }) });
		expect(hasClass(body, 'lev-die')).toBe(true);
	});
});
