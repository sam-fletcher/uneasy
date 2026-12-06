// availability.test.ts — the server's answers for a festivity, drawn as greyed
// options and duel targets. The client never works out availability itself: it
// reads the answer for the player the screen is drawn as (a watcher's copy is
// the acting player's), so the reason shows for everyone, not only the actor.

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SocializingTurn from './SocializingTurn.svelte';
import { refusalOf, type FestRes } from './options';

const ALICE = 1; // the guest at the picker
const BOB = 2; // a guest who owns nothing

// No host esteem rank on this screen, so the difficulty piece draws nothing.
const NO_PIECE = {
	plans: [],
	assets: [],
	players: [],
	rankings: [],
	currentPlayerID: ALICE,
	rollOutcome: null,
	activeRoll: null,
} as never;

const emptyFest = (availability?: FestRes['availability']): FestRes => ({
	guests: [ALICE, BOB],
	outcomes: {},
	guestMakes: {},
	guestMars: {},
	hostMakesTaken: [],
	guestRollIDs: {},
	guestIOUs: [],
	hostMarInsists: [],
	unchosenHostMars: [],
	acceptDuels: [],
	pendingDuelPlanID: null,
	pendingChallenge: null,
	centeredAssetIDs: [],
	centeredDrafts: [],
	availability,
});

describe('refusalOf', () => {
	it('is null when the server has not answered (an old tab, or a state saved before the answers)', () => {
		expect(refusalOf(emptyFest(), 'break_self', ALICE)).toBeNull();
	});

	it('is null for a player the server says may act', () => {
		const fest = emptyFest({ break_self: { [ALICE]: { unavailable: false } } });
		expect(refusalOf(fest, 'break_self', ALICE)).toBeNull();
	});

	it('returns the server reason for a player it refuses', () => {
		const fest = emptyFest({
			break_self: { [ALICE]: { unavailable: true, reason: 'No main character to break' } },
		});
		expect(refusalOf(fest, 'break_self', ALICE)).toBe('No main character to break');
	});

	it('is null when there is no player to ask about', () => {
		const fest = emptyFest({ challenger: { [ALICE]: { unavailable: true, reason: 'x' } } });
		expect(refusalOf(fest, 'challenger', null)).toBeNull();
	});
});

// The plain text of a rendered component, without markup or comments.
const plain = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');

describe('a guest with no main character sees break yourself greyed, with the reason', () => {
	const guestTurn = (fest: FestRes) =>
		render(SocializingTurn, {
			props: {
				plan: { id: 5, game_id: 1, status: 'resolving' } as never,
				fest,
				players: [
					{ id: ALICE, display_name: 'alice', seat_order: 1 },
					{ id: BOB, display_name: 'bob', seat_order: 2 },
				] as never,
				assets: [],
				currentPlayerID: ALICE,
				myRollID: 9,
				myEffectiveOutcome: 'mar',
				ctx: NO_PIECE,
				blockedByOtherRoll: false,
				activeRollerID: null,
				hostMarOwedBy: null,
				onPlansChanged: () => {},
			},
		}).body;

	it('draws the break chip unavailable and names the reason beside it', () => {
		const html = guestTurn(
			emptyFest({
				break_self: { [ALICE]: { unavailable: true, reason: 'No main character to break' } },
			}),
		);
		expect(html).toMatch(/<button[^>]*class="chip unavailable"[^>]*disabled[^>]*>/);
		expect(plain(html)).toContain('Break yourself');
		expect(plain(html)).toContain('Break yourself — No main character to break.');
	});

	it('draws no grey and no reason when the server allows the break', () => {
		const html = guestTurn(emptyFest({ break_self: { [ALICE]: { unavailable: false } } }));
		expect(html).not.toContain('unavailable');
		expect(plain(html)).not.toContain('No main character to break');
	});
});

describe('a challenger with nothing to stake sees the duel option greyed, with the reason', () => {
	const challengeTurn = (fest: FestRes) =>
		render(SocializingTurn, {
			props: {
				plan: { id: 5, game_id: 1, status: 'resolving' } as never,
				fest: { ...fest, pendingChallenge: null },
				players: [
					{ id: ALICE, display_name: 'alice', seat_order: 1 },
					{ id: BOB, display_name: 'bob', seat_order: 2 },
				] as never,
				assets: [],
				currentPlayerID: ALICE,
				myRollID: 9,
				myEffectiveOutcome: 'make',
				ctx: NO_PIECE,
				blockedByOtherRoll: false,
				activeRollerID: null,
				hostMarOwedBy: null,
				onPlansChanged: () => {},
			},
		}).body;

	it('greys the duel option for a challenger with nothing to stake, with the reason', () => {
		const html = challengeTurn(
			emptyFest({
				challenger: { [ALICE]: { unavailable: true, reason: 'Nothing to stake, so no duel can be called' } },
			}),
		);
		expect(plain(html)).toContain('Propose a duel — Nothing to stake, so no duel can be called.');
	});
});
