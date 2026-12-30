import { describe, expect, it } from 'vitest';
import { claimablePeers, controlledPeers, sceneSpeakerOf } from './controlledPeers';

const asset = (id: number, is_destroyed = false) => ({ id, is_destroyed }) as never;
const mainOf = (id: number, owner_id: number) => ({ id, owner_id, is_main_character: true }) as never;
const inTurn = { kind: 'turn', focus_player_id: 1 };
const sp = (peer_asset_id: number, controller_player_id: number | null) =>
	({ peer_asset_id, controller_player_id }) as never;

describe('controlledPeers', () => {
	it('returns my live peers and drops a destroyed one still listed in the scene', () => {
		const out = controlledPeers(inTurn, [sp(1, 7), sp(2, 7), sp(3, 8)], [asset(1), asset(2, true), asset(3)], 7);
		expect(out.map((a) => a.id)).toEqual([1]);
	});
	it('is empty with no player', () => {
		expect(controlledPeers(inTurn, [sp(1, 7)], [asset(1)], null)).toEqual([]);
	});
});

// A swap mid-scene can leave the owner's new main character in somebody else's row, or in a
// row nobody has claimed.
describe("the turn-scene owner's main character", () => {
	const peers = [sp(1, 7), sp(2, null)];
	const assets = [mainOf(1, 1), mainOf(2, 1)];
	it('is spoken for by the owner, whatever its row says', () => {
		for (const a of assets) expect(sceneSpeakerOf(inTurn, peers, a)).toBe(1);
		expect(controlledPeers(inTurn, peers, assets, 1)).toEqual(assets);
		expect(controlledPeers(inTurn, peers, assets, 7)).toEqual([]);
		expect(claimablePeers(inTurn, peers, assets, 7)).toEqual([]);
	});
	it('is an ordinary peer in a plan-scene', () => {
		expect(sceneSpeakerOf({ kind: 'plan', focus_player_id: 1 }, peers, assets[0])).toBe(7);
	});
});

describe('claimablePeers', () => {
	const turn = { kind: 'turn', focus_player_id: 1 };
	it("offers a non-focus player the focus player's peers nobody plays, never a destroyed one", () => {
		const out = claimablePeers(
			turn,
			[sp(1, null), sp(2, null), sp(3, 8), sp(4, 1)],
			[asset(1), asset(2, true), asset(3), asset(4)],
			7,
		);
		expect(out.map((a) => a.id)).toEqual([1]);
	});
	it('offers the focus player nothing: they cannot claim', () => {
		expect(claimablePeers(turn, [sp(1, null)], [asset(1)], 1)).toEqual([]);
	});
	it('offers nothing outside a turn-scene, with no scene, or with no player', () => {
		expect(claimablePeers({ kind: 'plan', focus_player_id: 1 }, [sp(1, null)], [asset(1)], 7)).toEqual([]);
		expect(claimablePeers(null, [sp(1, null)], [asset(1)], 7)).toEqual([]);
		expect(claimablePeers(turn, [sp(1, null)], [asset(1)], null)).toEqual([]);
	});
	it('skips a peer the asset list cannot find', () => {
		expect(claimablePeers(turn, [sp(9, null)], [asset(1)], 7)).toEqual([]);
	});
});
