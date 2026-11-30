import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import RollPhase, { takeButton } from './RollPhase.svelte';

/*
 * The take is one list and one main button (no take-or-spare layer): the loser's staked
 * assets at once, and a button that reads "Spare alice", "Pick 1 more" or "Take 2 staked
 * assets" from the pick. The ticked states are pinned through takeButton, which the
 * component renders from; the unticked ones render here.
 *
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
	{ id: 11, name: 'Alice Peer 2', owner_id: 1, is_destroyed: false, marginalia: [] },
	{ id: 12, name: 'Alice Peer 3', owner_id: 1, is_destroyed: false, marginalia: [] },
	{ id: 20, name: 'Bob Peer 1', owner_id: 2, is_destroyed: false, marginalia: [] },
	{ id: 21, name: 'Bob Peer 2', owner_id: 2, is_destroyed: false, marginalia: [] },
	{ id: 22, name: 'Bob Peer 3', owner_id: 2, is_destroyed: false, marginalia: [] },
] as never;
// Alice put up one stake; bob put up one (the default), or two for the make case.
const stakes = [{ id: 100, plan_id: 7, player_id: 1, asset_id: 10, is_resolved: false, hidden_die: null }] as never;
const aliceThreeStakes = [
	{ id: 100, plan_id: 7, player_id: 1, asset_id: 10, is_resolved: false, hidden_die: null },
	{ id: 101, plan_id: 7, player_id: 1, asset_id: 11, is_resolved: false, hidden_die: null },
	{ id: 102, plan_id: 7, player_id: 1, asset_id: 12, is_resolved: false, hidden_die: null },
	{ id: 200, plan_id: 7, player_id: 2, asset_id: 20, is_resolved: false, hidden_die: null },
] as never;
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
	stakes?: unknown; result?: number; difficulty?: number; plans?: unknown[];
	assets?: unknown; initialPicked?: number[]; raw?: boolean;
}) {
	const html = render(RollPhase, {
		props: {
			plan, plans: (opts.plans ?? [plan]) as never, duelRes, players, assets: (opts.assets ?? assets) as never,
			initialPicked: opts.initialPicked,
			stakes: (opts.stakes ?? stakes) as never,
			bouts: opts.bouts as never,
			currentPlayerID: opts.currentPlayerID,
			activeRoll: { id: 9, result: opts.result ?? 0, difficulty: opts.difficulty ?? 1, adjusted_difficulty: opts.difficulty ?? 1 } as never,
			rollOutcome: opts.rollOutcome,
			onPlansChanged: () => {},
		},
	}).body;
	return opts.raw ? html : plain(html);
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
		// One staked asset, so the take is every one of them: the list still comes first.
		expect(text).toContain('Alice Peer 1');
		expect(text).toContain('Spare alice');
		expect(text).not.toContain('Take the staked asset');
		expect(text).not.toContain('Spare alice instead');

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

// The take is one list and one button. alice staked three assets and bob one, so a mar
// lets bob take 1 (the difficulty) of her 3, or spare her.
describe('the take as a list', () => {
	const marPick = (who: number) => roll({
		bouts: [bobWonBout], currentPlayerID: who, rollOutcome: 'mar', stakes: aliceThreeStakes, difficulty: 1,
	});

	it('a mar lists every staked asset at once, with "Spare alice" as the main button', () => {
		const text = marPick(2);
		for (const n of ['Alice Peer 1', 'Alice Peer 2', 'Alice Peer 3']) expect(text).toContain(n);
		expect(text).toContain('bob may take 1 staked asset from alice, or spare them.');
		expect(text).toContain('Spare alice');
		// The lead-in, the counter and the second button are gone: the heading and the button say it.
		expect(text).not.toMatch(/Choose 1 of/);
		expect(text).not.toMatch(/Take \d\/\d/);
		expect(text).not.toContain('Spare alice instead');
		expect(text).not.toContain('Take 0');
		expect(text).toContain('Either choice is the last step');
	});

	it('a mar: only the opponent gets a button; the loser and a watcher read the same line', () => {
		for (const who of [1, 3]) {
			const text = marPick(who);
			expect(text).toContain('bob may take 1 staked asset from alice, or spare them.');
			expect(text).not.toMatch(/Spare alice|Pick \d more|Take \d staked/);
			expect(text).not.toContain('Alice Peer 2');
		}
	});

	it('a make has no spare: the button waits for the full count', () => {
		const text = roll({
			bouts: [tiedBout], currentPlayerID: 1, rollOutcome: 'make',
			stakes: [...(bobTwoStakes as never as unknown[]), { id: 202, plan_id: 7, player_id: 2, asset_id: 22, is_resolved: false, hidden_die: null }],
			result: 2, difficulty: 2,
		});
		expect(text).toContain('alice takes 2 staked assets from bob.');
		expect(text).toContain('Pick 2 more');
		expect(text).not.toMatch(/Spare/);
		expect(text).toContain('This is the last step');
		expect(text).not.toMatch(/\bstakes?\b(?! on| down)/);
	});

	it('the button follows the pick', () => {
		// A mar: nothing ticked spares, part of the count waits, the full count takes.
		expect(takeButton('mar', 0, 2)).toEqual({ kind: 'spare', disabled: false });
		expect(takeButton('mar', 1, 2)).toEqual({ kind: 'more', disabled: true, need: 1 });
		expect(takeButton('mar', 2, 2)).toEqual({ kind: 'take', disabled: false });
		expect(takeButton('mar', 1, 1)).toEqual({ kind: 'take', disabled: false });
		// A make: no spare, so nothing ticked waits too.
		expect(takeButton('make', 0, 2)).toEqual({ kind: 'more', disabled: true, need: 2 });
		expect(takeButton('make', 1, 2)).toEqual({ kind: 'more', disabled: true, need: 1 });
		expect(takeButton('make', 2, 2)).toEqual({ kind: 'take', disabled: false });
	});

	// Ticks: the wiring from the pick to the button, on a make of 2 out of bob's 3 staked assets.
	describe('with cards ticked', () => {
		const makePick = (initialPicked: number[], extra: Record<string, unknown> = {}) => roll({
			bouts: [tiedBout], currentPlayerID: 1, rollOutcome: 'make', result: 2, difficulty: 2,
			stakes: [
				{ id: 100, plan_id: 7, player_id: 1, asset_id: 10, is_resolved: false, hidden_die: null },
				{ id: 200, plan_id: 7, player_id: 2, asset_id: 20, is_resolved: false, hidden_die: null },
				{ id: 201, plan_id: 7, player_id: 2, asset_id: 21, is_resolved: false, hidden_die: null },
				{ id: 202, plan_id: 7, player_id: 2, asset_id: 22, is_resolved: false, hidden_die: null },
			],
			initialPicked, ...extra,
		});
		const buttonOf = (html: string) => html.match(/<button[^>]*class="action-btn[^>]*>/)?.[0] ?? '';

		it('part of the count reads "Pick 1 more" and is disabled', () => {
			expect(makePick([20])).toContain('Pick 1 more');
			expect(buttonOf(makePick([20], { raw: true }))).toContain('disabled');
		});

		it('the full count reads "Take 2 staked assets" and is enabled', () => {
			const text = makePick([20, 21]);
			expect(text).toContain('Take 2 staked assets');
			expect(text).not.toMatch(/Pick \d more/);
			expect(buttonOf(makePick([20, 21], { raw: true }))).not.toContain('disabled');
		});

		it('a mar with one ticked takes it instead of sparing', () => {
			const text = roll({
				bouts: [bobWonBout], currentPlayerID: 2, rollOutcome: 'mar', stakes: aliceThreeStakes, difficulty: 1,
				initialPicked: [11],
			});
			expect(text).toContain('Take 1 staked asset');
			expect(text).not.toContain('Spare alice');
		});

		it('a ticked asset that was destroyed no longer counts, so the claimant is not stranded', () => {
			// Alice Peer 2 was ticked and is then destroyed: its card is gone, so the one pick it
			// stood for is gone too. The button goes back to sparing; it must not offer to take a
			// card that no longer exists (the server answers 422 and the pick could not be undone).
			const destroyed = (assets as never as { id: number }[]).map(a => a.id === 11 ? { ...a, is_destroyed: true } : a);
			const text = roll({
				bouts: [bobWonBout], currentPlayerID: 2, rollOutcome: 'mar', stakes: aliceThreeStakes, difficulty: 1,
				initialPicked: [11], assets: destroyed,
			});
			expect(text).not.toContain('Alice Peer 2');
			expect(text).toContain('Spare alice');
			expect(text).not.toContain('Take 1 staked asset');
		});

		it('more ticked than the count is not ready', () => {
			expect(takeButton('make', 3, 2)).toEqual({ kind: 'over', disabled: true, extra: 1 });
			expect(makePick([20, 21, 22])).toContain('Untick 1');
		});
	});
});
