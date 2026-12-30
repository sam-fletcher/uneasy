import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostMakeDraft, hostMarDraft } from './festivityDraft.svelte';
import { readSaved, savedKey } from '#lib/savedText.svelte.js';

// What the host has picked and typed in the Make picker and the pending-Mar card
// lives here, keyed by the plan, so it survives both cards being unmounted while
// a duel is pending (a guest's challenge, or the nested duel it becomes).

describe('hostMakeDraft', () => {
	beforeEach(() => hostMakeDraft.begin(-999, null)); // a plan no test uses, so each starts fresh

	it('keeps the picks when the same plan begins again, as a remount does', () => {
		hostMakeDraft.begin(7, null);
		hostMakeDraft.picked = 'spread_rumor';
		hostMakeDraft.rumor = 'half a rumo';
		hostMakeDraft.peerName = 'Lord Pell';

		hostMakeDraft.begin(7, null); // the card mounts again after the challenge is answered
		expect(hostMakeDraft.picked).toBe('spread_rumor');
		expect(hostMakeDraft.rumor).toBe('half a rumo');
		expect(hostMakeDraft.peerName).toBe('Lord Pell');
	});

	it('starts clean for a different plan', () => {
		hostMakeDraft.begin(7, null);
		hostMakeDraft.picked = 'challenge_duel';
		hostMakeDraft.duelTargetID = 3;

		hostMakeDraft.begin(8, null);
		expect(hostMakeDraft.picked).toBeNull();
		expect(hostMakeDraft.duelTargetID).toBeNull();
	});

	it('clear drops every pick once the make is sent', () => {
		hostMakeDraft.begin(7, null);
		hostMakeDraft.picked = 'introduce_peer';
		hostMakeDraft.peerName = 'Lord Pell';
		hostMakeDraft.peerMarginalia = 'Owes everyone';
		hostMakeDraft.assetID = 4;

		hostMakeDraft.sendingUnlessEdited()();
		expect(hostMakeDraft.picked).toBeNull();
		expect(hostMakeDraft.peerName).toBe('');
		expect(hostMakeDraft.peerMarginalia).toBe('');
		expect(hostMakeDraft.assetID).toBeNull();
	});

	it("keeps a duel's terms until it is sent, and clear resets them", () => {
		hostMakeDraft.begin(7, null);
		hostMakeDraft.picked = 'challenge_duel';
		hostMakeDraft.duelTargetID = 3;
		hostMakeDraft.duelType = 'wits';
		hostMakeDraft.duelPlace = 'The sunken garden.';

		hostMakeDraft.begin(7, null); // a remount, before the make is sent
		expect(hostMakeDraft.duelType).toBe('wits');
		expect(hostMakeDraft.duelPlace).toBe('The sunken garden.');

		hostMakeDraft.sendingUnlessEdited()();
		expect(hostMakeDraft.duelType).toBe('arms');
		expect(hostMakeDraft.duelPlace).toBe('');
	});
});

describe('hostMarDraft', () => {
	beforeEach(() => hostMarDraft.begin(-999, null, null));

	it('keeps the picks when the same insistence is answered again after a remount', () => {
		hostMarDraft.begin(7, 21, null);
		hostMarDraft.picked = 'rumor_about_you';
		hostMarDraft.rumor = 'It is said the host watered the wine.';

		hostMarDraft.begin(7, 21, null);
		expect(hostMarDraft.picked).toBe('rumor_about_you');
		expect(hostMarDraft.rumor).toBe('It is said the host watered the wine.');
	});

	it("starts clean for the next guest's insistence, and for a different plan", () => {
		hostMarDraft.begin(7, 21, null);
		hostMarDraft.picked = 'break_self';
		hostMarDraft.marginaliaID = 5;

		hostMarDraft.begin(7, 22, null);
		expect(hostMarDraft.picked).toBeNull();
		expect(hostMarDraft.marginaliaID).toBeNull();

		hostMarDraft.picked = 'accept_duels';
		hostMarDraft.begin(8, 22, null);
		expect(hostMarDraft.picked).toBeNull();
	});
});

// The table's echo can move the card to the next step before the request's own reply arrives.
// What the reply clears is what was sent; what is being typed by then stays.
describe('a reply that arrives after the card has moved on', () => {
	const HOST = { gameID: 4, playerID: 9 };
	const saved = (scope: string) => readSaved(savedKey(HOST, scope));

	beforeEach(() => {
		const entries = new Map<string, string>();
		vi.stubGlobal('window', {
			localStorage: {
				getItem: (k: string) => entries.get(k) ?? null,
				setItem: (k: string, v: string) => entries.set(k, v),
				removeItem: (k: string) => entries.delete(k),
			},
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('forgets the mar that was settled and keeps the next guest’s', () => {
		hostMarDraft.begin(31, 21, HOST);
		hostMarDraft.rumor = 'about the first guest';
		const sent = hostMarDraft.sending();
		hostMarDraft.begin(31, 22, HOST); // the echo: the next insistence is up
		hostMarDraft.picked = 'rumor_about_you';
		hostMarDraft.rumor = 'about the second guest';
		sent();

		expect(saved('plan:31:hostmar:21')).toBeNull();
		expect(saved('plan:31:hostmar:22')).toBe('about the second guest');
		expect(hostMarDraft.rumor).toBe('about the second guest');
		expect(hostMarDraft.picked).toBe('rumor_about_you');
	});

	it('forgets the make that was sent and keeps the next festivity’s', () => {
		hostMakeDraft.begin(32, HOST);
		hostMakeDraft.rumor = 'of the first night';
		const sent = hostMakeDraft.sendingUnlessEdited();
		hostMakeDraft.begin(33, HOST);
		hostMakeDraft.picked = 'spread_rumor';
		hostMakeDraft.rumor = 'of the second night';
		sent();

		expect(saved('plan:32:hostmake:rumor')).toBeNull();
		expect(saved('plan:33:hostmake:rumor')).toBe('of the second night');
		expect(hostMakeDraft.picked).toBe('spread_rumor');
	});

	it('for a make sent and since followed by another, drops what still reads as sent and keeps what was edited', () => {
		hostMakeDraft.begin(34, HOST);
		hostMakeDraft.picked = 'spread_rumor';
		hostMakeDraft.rumor = 'as it was sent';
		const landed = hostMakeDraft.sendingUnlessEdited();
		hostMakeDraft.picked = 'introduce_peer';
		hostMakeDraft.peerName = 'typed since';
		landed();

		expect(saved('plan:34:hostmake:rumor')).toBeNull();
		expect(hostMakeDraft.peerName).toBe('typed since');
		expect(hostMakeDraft.picked).toBe('introduce_peer');
	});

	it('keeps the pick that shows words edited since', () => {
		hostMakeDraft.begin(36, HOST);
		hostMakeDraft.picked = 'spread_rumor';
		hostMakeDraft.rumor = 'as it was sent';
		const landed = hostMakeDraft.sendingUnlessEdited();
		hostMakeDraft.rumor = 'rewritten since';
		landed();

		expect(hostMakeDraft.picked).toBe('spread_rumor');
		expect(hostMakeDraft.rumor).toBe('rewritten since');
	});

	it("keeps a duel's picks when only its kind was changed since", () => {
		hostMakeDraft.begin(39, HOST);
		hostMakeDraft.picked = 'challenge_duel';
		hostMakeDraft.duelTargetID = 3;
		const landed = hostMakeDraft.sendingUnlessEdited();
		hostMakeDraft.duelType = 'wits';
		landed();

		expect(hostMakeDraft.picked).toBe('challenge_duel');
		expect(hostMakeDraft.duelType).toBe('wits');
	});

	it("waits for nothing from another plan's makes", () => {
		hostMakeDraft.begin(37, HOST);
		hostMakeDraft.unanswered.sent(0, 'on the old plan', vi.fn());
		hostMakeDraft.begin(38, HOST);
		const landed = vi.fn();
		hostMakeDraft.unanswered.sent(0, 'on the new one', landed);
		hostMakeDraft.unanswered.seen(1);

		expect(landed).toHaveBeenCalledTimes(1);
	});

	it('clears the picks too when nothing was touched, a peer the card dropped included', () => {
		hostMakeDraft.begin(35, HOST);
		hostMakeDraft.picked = 'take_center_peer';
		hostMakeDraft.assetID = 4;
		const landed = hostMakeDraft.sendingUnlessEdited();
		hostMakeDraft.assetID = null; // the card, finding the peer no longer on offer
		landed();

		expect(hostMakeDraft.picked).toBeNull();
	});
});
