import { describe, expect, it } from 'vitest';
import { claimablePeers, controlledPeers } from './controlledPeers';

const asset = (id: number, is_destroyed = false) => ({ id, is_destroyed }) as never;
const sp = (peer_asset_id: number, controller_player_id: number | null) =>
	({ peer_asset_id, controller_player_id }) as never;

describe('controlledPeers', () => {
	it('returns my live peers and drops a destroyed one still listed in the scene', () => {
		const out = controlledPeers([sp(1, 7), sp(2, 7), sp(3, 8)], [asset(1), asset(2, true), asset(3)], 7);
		expect(out.map((a) => a.id)).toEqual([1]);
	});
	it('is empty with no player', () => {
		expect(controlledPeers([sp(1, 7)], [asset(1)], null)).toEqual([]);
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
