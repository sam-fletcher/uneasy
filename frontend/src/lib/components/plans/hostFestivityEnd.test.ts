import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import HostFestivityPanel from './HostFestivityPanel.svelte';
import type { PlanContext } from './types';
import { copyContext } from '$lib/plans/copyContext';

// Ending the event is the host's own optional move (ruled 2026-12-02, round 16). Live, for the host
// or their stand-in, it sits in the step's body. Inside a watcher's copy it is drawn BELOW the copy,
// under the "Your move" sub-heading, and only while the server would accept it: every guest chosen,
// no mar IOU, no Mar owed, and no duel challenge or nested duel pausing the table. A guest never sees it.

const HOST = 1;
const BOB = 2;
const CAROL = 3;
const PLAYERS = [
	{ id: HOST, display_name: 'alice' },
	{ id: BOB, display_name: 'bob' },
	{ id: CAROL, display_name: 'carol' },
];

// Everyone has settled: the host took the one make for hosting, bob opted out, carol made.
const SETTLED = { [HOST]: 'host', [BOB]: 'opt_out', [CAROL]: 'make' };

beforeAll(() => vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} }));
afterAll(() => vi.unstubAllGlobals());

interface Opts {
	viewer: number;
	/** The first player the game waits on, when the viewer is not one of them: the panel is drawn as them. */
	copyOf?: number;
	outcomes?: Record<string, string>;
	guestRollIDs?: Record<string, number>;
	guestIOUs?: number[];
	unchosenHostMars?: number[];
	pendingChallenge?: unknown;
	pendingDuelPlanID?: number | null;
}

function draw({ viewer, copyOf, outcomes = SETTLED, guestRollIDs = {}, guestIOUs = [], unchosenHostMars = [],
	pendingChallenge = null, pendingDuelPlanID = null }: Opts): string {
	const plan = {
		id: 5, game_id: 1, plan_type: 'host_festivity', status: 'resolving', preparer_id: HOST,
		resolution_data: JSON.stringify({
			festivity: {
				outcomes, guest_roll_ids: guestRollIDs, guest_ious: guestIOUs, unchosen_host_mars: unchosenHostMars,
				pending_challenge: pendingChallenge, pending_duel_plan_id: pendingDuelPlanID,
			},
		}),
	};
	const ctx = copyContext({
		gameID: 1, currentRow: 5, endingMode: null, plans: [plan] as never, assets: [], players: PLAYERS as never,
		rankings: [], currentPlayerID: viewer, focusPlayerID: null, isFocusPlayer: false,
		rollActive: false, rollOutcome: null, activeRoll: null,
		onRollCreated: () => {}, onPlansChanged: () => {}, onPlanPrepared: () => {},
		readOnly: false, prepDraft: null, emitPrepDraft: () => {},
	} as unknown as PlanContext, copyOf ?? null);
	return render(HostFestivityPanel, { props: { ctx, plan: plan as never, mode: 'resolve' } }).body;
}

// The End button's own tag, so a test can see whether it is disabled.
const endButton = (html: string) => html.match(/<button[^>]*>\s*End the event\s*<\/button>/)?.[0] ?? null;
// The viewer's own optional moves, drawn below a copy: everything from their sub-heading on.
const ownMoves = (html: string) => {
	const at = html.indexOf('class="own-moves"');
	return at < 0 ? null : html.slice(at);
};

describe('End the event, for the host, once it is endable', () => {
	it('is drawn, and enabled, for the host live once every guest has settled', () => {
		const html = draw({ viewer: HOST });
		expect(endButton(html)).not.toBeNull();
		expect(endButton(html)).not.toContain('disabled');
	});

	it('is not drawn at all while the event cannot end: no disabled stub, no tooltip', () => {
		// carol is still rolling, so the host cannot wind the event down yet.
		const html = draw({ viewer: HOST, outcomes: { [HOST]: 'host', [BOB]: 'opt_out' }, guestRollIDs: { [CAROL]: 31 } });
		expect(html).not.toContain('End the event');
		expect(html).not.toContain('Everyone must settle first');
		expect(html).not.toContain('You can end the event once');
	});

	it('is not drawn while a mar IOU or an unchosen Mar holds the event open', () => {
		expect(draw({ viewer: HOST, guestIOUs: [BOB] })).not.toContain('End the event');
		expect(draw({ viewer: HOST, unchosenHostMars: [BOB] })).not.toContain('End the event');
	});

	it('is not drawn while a duel challenge or a nested duel pauses the table (the server refuses it then)', () => {
		expect(draw({ viewer: HOST, pendingChallenge: { challenger_id: CAROL, target_id: BOB } })).not.toContain('End the event');
		expect(draw({ viewer: HOST, pendingDuelPlanID: 77 })).not.toContain('End the event');
	});

	it('is never drawn to a guest, live or in a copy', () => {
		expect(draw({ viewer: BOB })).not.toContain('End the event');
		expect(draw({ viewer: BOB, copyOf: HOST })).not.toContain('End the event');
	});
});

describe("End the event is the host's own move, drawn below a watcher's copy", () => {
	it('is not in the body of a copy: it sits under the "Your move" sub-heading after the copy', () => {
		// Live for the host, the copy of nobody: the body draws it, and there is no own-moves block.
		expect(ownMoves(draw({ viewer: HOST }))).toBeNull();
		// A viewer inside a copy (the host, while the game waits on someone else) gets it below the copy.
		const html = draw({ viewer: HOST, copyOf: BOB });
		const below = ownMoves(html);
		expect(below).not.toBeNull();
		expect(below).toContain('<h3 class="sub-heading">Your move</h3>');
		expect(below).toContain('End the event');
		expect(html.slice(0, html.indexOf('class="own-moves"'))).not.toContain('End the event');
	});

	it('is drawn in normal colours, not greyed with the copy', () => {
		expect(draw({ viewer: HOST, copyOf: BOB })).toContain('<div data-watching="off" class="own-moves">');
	});

	it('a guest watching the host\'s copy sees the copy and no End button', () => {
		// The host has a make to take; the event is endable. The guest is not the host, so no End.
		const html = draw({ viewer: BOB, copyOf: HOST });
		expect(html).not.toContain('End the event');
		expect(ownMoves(html)).toBeNull();
	});
});
