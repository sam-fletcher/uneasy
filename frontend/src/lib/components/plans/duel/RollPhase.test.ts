import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import RollPhase from './RollPhase.svelte';

/*
 * The final roll says only the take and its pick. Who won how many dice, and how
 * many a tie lost, is the bouts' finished line (BoutsLine, pinned in
 * boutsScreen.test.ts), so the roll must not repeat those counts in words, and it
 * has no heading or general sentence of its own: nothing is drawn until the roll
 * lands. Its copy calls the loser's stakes "staked assets"; "stake" is only ever a
 * verb there.
 */

const plain = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const players = [
	{ id: 1, display_name: 'alice', seat_order: 1 },
	{ id: 2, display_name: 'bob', seat_order: 2 },
	{ id: 3, display_name: 'carol', seat_order: 3 },
] as never;

const plan = { id: 7, game_id: 1, preparer_id: 1, target_player_id: 2, status: 'resolving', result: null } as never;
const assets = [
	{ id: 10, name: 'Alice Peer 1', owner_id: 1, is_destroyed: false, marginalia: [] },
	{ id: 20, name: 'Bob Peer 1', owner_id: 2, is_destroyed: false, marginalia: [] },
	{ id: 21, name: 'Bob Peer 2', owner_id: 2, is_destroyed: false, marginalia: [] },
] as never;
// Alice put up one stake; bob put up one (the default), or two for the make case.
const stakes = [{ id: 100, plan_id: 7, player_id: 1, asset_id: 10, is_resolved: false, hidden_die: null }] as never;
const bobTwoStakes = [
	{ id: 100, plan_id: 7, player_id: 1, asset_id: 10, is_resolved: false, hidden_die: null },
	{ id: 200, plan_id: 7, player_id: 2, asset_id: 20, is_resolved: false, hidden_die: null },
	{ id: 201, plan_id: 7, player_id: 2, asset_id: 21, is_resolved: false, hidden_die: null },
] as never;

// A tied final bout: alice (the preparer) put up one stake and so did bob. Both
// dice were set aside and nobody won them, so the roll has no dice at all.
const tiedBout = {
	id: 1, plan_id: 7, bout_number: 1, declarer_id: 1, declarer_stake_id: 100, responder_id: 2,
	responder_stake_id: 200, declaration: 'high', declarer_die: 4, responder_die: 4, winner_id: null,
	is_match: true, created_at: '', resolved_at: 'x',
};
// The preparer won nothing; bob won the one bout that was decided.
const bobWonBout = {
	id: 2, plan_id: 7, bout_number: 1, declarer_id: 1, declarer_stake_id: 100, responder_id: 2,
	responder_stake_id: 200, declaration: 'high', declarer_die: 2, responder_die: 6, winner_id: 2,
	is_match: false, created_at: '', resolved_at: 'x',
};
const duelRes = {
	duelType: 'arms', phase: 'roll', initiativeID: null, prepChampID: null, targChampID: null,
	prepChampDeclared: true, targChampDeclared: true, currentBout: 1,
} as never;

function roll(opts: {
	bouts: unknown[]; currentPlayerID: number; rollOutcome: 'make' | 'mar' | null;
	stakes?: unknown; result?: number; difficulty?: number;
}) {
	return plain(render(RollPhase, {
		props: {
			plan, duelRes, players, assets, stakes: (opts.stakes ?? stakes) as never,
			bouts: opts.bouts as never,
			currentPlayerID: opts.currentPlayerID,
			activeRoll: { id: 9, result: opts.result ?? 0, difficulty: opts.difficulty ?? 1, adjusted_difficulty: opts.difficulty ?? 1 } as never,
			rollOutcome: opts.rollOutcome,
			onPlansChanged: () => {},
		},
	}).body);
}

describe('the final roll', () => {
	it('draws nothing while the dice are out', () => {
		expect(roll({ bouts: [tiedBout], currentPlayerID: 2, rollOutcome: null })).toBe('');
	});

	it('is the take and its pick, and says nothing the bouts line already says', () => {
		// Bob (the opponent of a drawn duel's preparer) is asked to take the staked asset.
		const text = roll({ bouts: [tiedBout], currentPlayerID: 2, rollOutcome: 'mar' });
		expect(text).not.toContain('The take');
		expect(text).not.toContain('The final roll');
		expect(text).not.toContain('Accumulated dice from the bouts feed');
		expect(text).toContain('bob may take 1 staked asset from alice, or spare them.');
		expect(text).toContain('Take the staked asset');
		expect(text).toContain('Spare alice');

		expect(text).not.toMatch(/actor pool/);
		expect(text).not.toMatch(/form interference/);
		expect(text).not.toMatch(/dice set aside|won by nobody|drop out/);
		expect(text).not.toMatch(/none to count/);
	});

	it('says the same for a watcher, who has no button', () => {
		const text = roll({ bouts: [tiedBout], currentPlayerID: 3, rollOutcome: 'mar' });
		expect(text).toContain('bob may take 1 staked asset from alice, or spare them.');
		expect(text).not.toMatch(/Take the|Spare/);
		expect(text).not.toMatch(/actor pool|form interference|won by nobody|dice set aside/);
	});

	it('is the same when the preparer won no dice', () => {
		const text = roll({ bouts: [bobWonBout], currentPlayerID: 2, rollOutcome: 'mar' });
		expect(text).not.toContain('The take');
		expect(text).toContain('bob may take 1 staked asset from alice, or spare them.');
		expect(text).not.toMatch(/won no dice|won 2|actor pool|form interference/);
	});

	it('a make says the winner takes staked assets, with no "stake" noun', () => {
		// Alice wins the make and bob's two staked assets are both within the take: settled, no pick.
		const text = roll({
			bouts: [tiedBout], currentPlayerID: 1, rollOutcome: 'make', stakes: bobTwoStakes, result: 2, difficulty: 2,
		});
		expect(text).toContain('alice takes 2 staked assets from bob.');
		expect(text).toContain('Nothing to choose');
		expect(text).not.toMatch(/\bstakes?\b(?! on| down)/);
	});
});
