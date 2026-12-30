import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Asset, Player, Scene, ScenePeerView } from '#lib/api/index.js';
import ChatPanel from './ChatPanel.svelte';

// Server rendering also runs `onDestroy`, which reports the read marker.
vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	updateReadMarker: vi.fn(async () => ({ last_read_post_id: 0 })),
}));

/*
 * Who gets the "Speaking as" picker. The server lets anyone who controls a
 * peer in the scene speak as it (validateSpeakingAs), so the composer must
 * offer it to every such player, not only the focus player. The picker is
 * drawn only when there is a choice, i.e. at least one character besides
 * "yourself".
 */

const player = (id: number, name: string): Player =>
	({
		id,
		game_id: 1,
		account_id: id,
		display_name: name,
		is_facilitator: id === 1,
		token_color: null,
		seat_order: id,
	}) as Player;
const players = [player(1, 'Ash'), player(2, 'Wren'), player(3, 'otto')];

const mc = (id: number, owner: number, name: string): Asset =>
	({
		id,
		game_id: 1,
		owner_id: owner,
		asset_type: 'peer',
		name,
		is_main_character: true,
		is_destroyed: false,
		marginalia: [],
	}) as unknown as Asset;
const assets = [
	mc(11, 1, "Ash's main character"),
	mc(12, 2, "Wren's main character"),
	mc(13, 3, "otto's main character"),
	{ ...mc(14, 1, "Ash's steward"), is_main_character: false },
];

// A turn-scene Ash (player 1) is focusing; she added Wren's and otto's main
// characters, each handed to its own player.
const scene = { id: 1, game_id: 1, kind: 'turn', focus_player_id: 1, plan_id: null } as unknown as Scene;
const peers: ScenePeerView[] = [
	{ peer_asset_id: 12, controller_player_id: 2 },
	{ peer_asset_id: 13, controller_player_id: 3 },
];

function renderAs(currentPlayerID: number, over: { peers?: ScenePeerView[]; scene?: Scene | null } = {}) {
	return render(ChatPanel, {
		props: {
			gameID: 1,
			feed: {
				gameID: 1,
				posts: [],
				mode: 'live',
				hasMoreBefore: false,
				hasMoreAfter: false,
				lastReadPostID: 0,
				initialReadMarker: 0,
				loadingOlder: false,
				syncedAt: null,
				syncedTo: null,
				ownPosts: [],
			},
			players,
			currentPlayerID,
			chatWindow: 1,
			typingLabel: '',
			plans: [],
			assets,
			activeScene: over.scene === undefined ? scene : over.scene,
			activeScenePeers: over.peers ?? peers,
		},
	}).body;
}

describe('the "Speaking as" picker', () => {
	it('is offered to the focus player, who is in every turn-scene', () => {
		const body = renderAs(1);
		expect(body).toContain('persona-bar');
	});

	it('is offered to a non-focus player who controls their own main character in the scene', () => {
		const body = renderAs(2);
		expect(body).toContain('persona-bar');
		expect(body).toContain('Speaking as');
	});

	it("is offered to a non-focus player who controls someone else's peer", () => {
		const body = renderAs(2, { peers: [{ peer_asset_id: 14, controller_player_id: 2 }] });
		expect(body).toContain('persona-bar');
	});

	it("never offers a turn scene owner's main character to anyone else, whatever row holds it", () => {
		expect(renderAs(2, { peers: [{ peer_asset_id: 11, controller_player_id: 2 }] })).not.toContain('persona-bar');
		expect(renderAs(2, { peers: [{ peer_asset_id: 11, controller_player_id: null }] })).not.toContain('persona-bar');
	});

	it('is not offered to a player who controls nothing in the scene', () => {
		const body = renderAs(3, { peers: [{ peer_asset_id: 12, controller_player_id: 2 }] });
		expect(body).not.toContain('persona-bar');
	});

	it('is not offered outside a scene', () => {
		expect(renderAs(2, { scene: null, peers: [] })).not.toContain('persona-bar');
	});
});

describe('who the box starts as (lib/chat/chatSpeaker)', () => {
	it("is the focus player's main character, with the Says / Does toggle, though others are listed", () => {
		const body = renderAs(1, { peers: [{ peer_asset_id: 14, controller_player_id: 1 }] });
		expect(body).toContain('aria-label="Speaking as Ash\'s main character"');
		expect(body).toMatch(/aria-checked="true"[^>]*>Says</);
	});

	it("is another player's first character in the scene", () => {
		expect(renderAs(2)).toContain('aria-label="Speaking as Wren\'s main character"');
	});
});
