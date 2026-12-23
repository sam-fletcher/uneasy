// hostRefusals.test.ts — the host's greyed options and targets, drawn from the
// server's answers. The host's own cards (HostChoosing, HostPendingMar) are drawn
// here as the host and as a Make Demands stand-in. The reasons name no one, so a
// stand-in reads the same line as the host, with no "you" about the preparer.

import { screenOf } from '../standInFixture';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import HostChoosing from './HostChoosing.svelte';
import HostPendingMar from './HostPendingMar.svelte';
import { hostMakeDraft, hostMarDraft } from '#lib/festivityDraft.svelte.js';
import type { FestRes } from './options';

const PLAN_ID = 5;
const HOST = 1; // the preparer
const BOB = 2; // a guest who owns nothing

const players = [
	{ id: HOST, display_name: 'alice', seat_order: 1 },
	{ id: BOB, display_name: 'bob', seat_order: 2 },
] as never;

const plan = { id: 5, game_id: 1, status: 'resolving', preparer_id: HOST } as never;

const fest = (availability: FestRes['availability']): FestRes => ({
	guests: [HOST, BOB],
	outcomes: { [String(BOB)]: 'opt_out' },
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

// The plain text of a rendered component, without markup or comments.
const plain = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');

const NOTHING_TO_STAKE = 'Nothing to stake, so no duel can be taken up';
const NO_CALL = 'Nothing to stake, so no duel can be called';

// A host with an earned make, the duel picker open on BOB, and BOB refused.
const challengePicker = (amHost: boolean, availability: FestRes['availability']) => {
	hostMakeDraft.begin(PLAN_ID, null);
	hostMakeDraft.picked = 'challenge_duel';
	hostMakeDraft.duelTargetID = null;
	return render(HostChoosing, {
		context: screenOf(amHost ? HOST : BOB),
		props: {
			plan,
			plans: [],
			fest: fest(availability),
			players,
			assets: [],
			amHost,
			blockedByOtherRoll: false,
			activeRollerID: null,
			onPlansChanged: () => {},
		},
	}).body;
};

describe('the host picks a duel target who has nothing to stake', () => {
	const refusedBob = {
		challenge_target: { [BOB]: { unavailable: true, reason: NOTHING_TO_STAKE } },
	};

	it('greys that target: the chip is unavailable and disabled', () => {
		const html = challengePicker(true, refusedBob);
		expect(html).toMatch(/<button[^>]*class="chip unavailable"[^>]*disabled[^>]*>/);
	});

	it('names the reason beside the greyed target', () => {
		const text = plain(challengePicker(true, refusedBob));
		expect(text).toContain(`bob — ${NOTHING_TO_STAKE}.`);
	});

	it('leaves a target the server allows live, with no reason', () => {
		const html = challengePicker(true, { challenge_target: { [BOB]: { unavailable: false } } });
		expect(html).not.toContain('class="chip unavailable"');
		expect(plain(html)).not.toContain(NOTHING_TO_STAKE);
	});
});

describe("a Make Demands stand-in reads the host's refusals as the host's", () => {
	it('shows the duel refusal without "you" about the preparer', () => {
		const text = plain(
			challengePicker(false, {
				challenger: { [HOST]: { unavailable: true, reason: NO_CALL } },
			}),
		);
		// The line names the option and the reason, and neither has a pronoun for the
		// preparer, so the same words serve the host and the stand-in.
		expect(text).toContain(`Propose a duel — ${NO_CALL}.`);
	});
});

describe("the host's insisted mar shows break yourself refused, with its reason", () => {
	const marCard = (breakRefusal: string | null) => {
		hostMarDraft.begin(PLAN_ID, BOB, null);
		hostMarDraft.sending()();
		return plain(
			render(HostPendingMar, {
				context: screenOf(HOST),
				props: {
					plan,
					players,
					assets: [],
					unchosenHostMars: [BOB],
					breakRefusal,
					blockedByOtherRoll: false,
					activeRollerID: null,
					onPlansChanged: () => {},
				},
			}).body,
		);
	};

	it('names the reason under the break option', () => {
		const text = marCard('No main character to break');
		expect(text).toContain('Break your main character');
		expect(text).toContain('No main character to break');
	});

	it('shows no reason when the server allows the break', () => {
		const text = marCard(null);
		expect(text).toContain('Break your main character');
		expect(text).not.toContain('No main character to break');
	});
});
