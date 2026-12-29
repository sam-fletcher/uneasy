import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { screenOf } from './standInFixture';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import HostFestivityPanel from './HostFestivityPanel.svelte';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// Ending the event is the host's own STEP, not an optional move (owner, 2026-12-03, amending the 2026-12-02
// edge ruling). The server accepts End only once every guest has settled, and from then on the game waits on
// the host alone. So it is the step's main button, drawn in the BODY for the player the screen is drawn as:
// live on the host's own screen, and in a guest's copy of it (grey and inert there, by copyGuard). It is
// drawn only while the server would accept it: every guest chosen, no mar IOU, no Mar owed, and no duel
// challenge or nested duel pausing the table. It never sits under "While you wait", the heading of a
// viewer's own optional moves below a copy; and with no such move that block is not drawn at all.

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
	/** The table's other plans: a nested duel is one of them, with the status the server holds for it. */
	otherPlans?: { id: number; plan_type: string; status: string }[];
}

function draw({
	viewer,
	copyOf,
	outcomes = SETTLED,
	guestRollIDs = {},
	guestIOUs = [],
	unchosenHostMars = [],
	pendingChallenge = null,
	pendingDuelPlanID = null,
	otherPlans = [],
}: Opts): string {
	const plan = {
		id: 5,
		game_id: 1,
		plan_type: 'host_festivity',
		status: 'resolving',
		preparer_id: HOST,
		resolution_data: JSON.stringify({
			festivity: {
				outcomes,
				guest_roll_ids: guestRollIDs,
				guest_ious: guestIOUs,
				unchosen_host_mars: unchosenHostMars,
				pending_challenge: pendingChallenge,
				pending_duel_plan_id: pendingDuelPlanID,
			},
		}),
	};
	const ctx = copyContext(
		{
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan, ...otherPlans] as never,
			assets: [],
			players: PLAYERS as never,
			rankings: [],
			currentPlayerID: viewer,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: null,
			activeRoll: null,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as unknown as PlanContext,
		copyOf ?? null,
	);
	return render(HostFestivityPanel, {
		context: screenOf(ctx.currentPlayerID, ctx.copy),
		props: { ctx, plan: plan as never, mode: 'resolve' },
	}).body;
}

// The End button's own tag, so a test can see whether it is disabled.
// Prettier wraps the line, which HTML renders as one space.
const textOf = (html: string) =>
	html
		.replace(/<!--.*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');
const endButton = (html: string) => html.match(/<button[^>]*>\s*End the event\s*<\/button>/)?.[0] ?? null;
// The viewer's own optional moves, drawn below a copy: everything from their sub-heading on.
const ownMoves = (html: string) => {
	const at = html.indexOf('class="own-moves');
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
		expect(draw({ viewer: HOST, pendingChallenge: { challenger_id: CAROL, target_id: BOB } })).not.toContain(
			'End the event',
		);
		expect(draw({ viewer: HOST, pendingDuelPlanID: 77 })).not.toContain('End the event');
		const underway = [{ id: 77, plan_type: 'propose_duel', status: 'resolving' }];
		expect(draw({ viewer: HOST, pendingDuelPlanID: 77, otherPlans: underway })).not.toContain('End the event');
	});

	it('is drawn when the duel it names has resolved: a festivity the duel never freed must still end', () => {
		// The server stored the duel's result, and the refresh that clears the festivity's pending duel
		// never ran (the server stopped between the two). The server ignores a resolved duel; so must the panel.
		const resolved = [{ id: 77, plan_type: 'propose_duel', status: 'resolved' }];
		const html = draw({ viewer: HOST, pendingDuelPlanID: 77, otherPlans: resolved });
		expect(endButton(html)).not.toBeNull();
	});

	it("is never drawn on a guest's own live screen", () => {
		expect(draw({ viewer: BOB })).not.toContain('End the event');
	});
});

describe("End the event is the step's main button, in the body of the host's screen and of a copy of it", () => {
	it('is in the body for the host live, with no own-moves block', () => {
		const html = draw({ viewer: HOST });
		expect(endButton(html)).not.toBeNull();
		expect(ownMoves(html)).toBeNull();
	});

	it('a guest watching the host\'s copy sees End in the copy\'s body, never under "While you wait"', () => {
		// Every guest has settled and the game waits on the host alone: the guest's screen is a copy of the host's.
		const html = draw({ viewer: BOB, copyOf: HOST });
		expect(endButton(html)).not.toBeNull();
		expect(ownMoves(html)).toBeNull();
		expect(html).not.toContain('While you wait');
	});

	it("the copy's End is the host's own screen: the same button and note, and the unclaimed makes named", () => {
		const live = draw({ viewer: HOST, outcomes: { ...SETTLED, [CAROL]: 'make' } });
		const copy = draw({ viewer: CAROL, copyOf: HOST, outcomes: { ...SETTLED, [CAROL]: 'make' } });
		for (const html of [live, copy]) {
			expect(endButton(html)).not.toBeNull();
			// The instruction keeps the host's words in the copy.
			expect(html).toContain('This is the last step: Host Festivity resolves when you end the event.');
		}
		// The forfeit is a fact about whose makes they are (design principle 10).
		expect(textOf(live)).toMatch(/Ending now forfeits your \d+ unclaimed Makes?\./);
		const host = PLAYERS.find((p) => p.id === HOST)!.display_name;
		expect(textOf(copy)).toMatch(new RegExp(`Ending now forfeits ${host}'s \\d+ unclaimed Makes?\\.`));
		expect(textOf(copy)).not.toMatch(/forfeits your/);
	});

	it('is not drawn under "While you wait" for a viewer who is not the one the screen is drawn as', () => {
		// The host, in a copy of bob's screen (a state the server never reaches: End needs the game waiting on the host).
		const html = draw({ viewer: HOST, copyOf: BOB });
		// His earned makes are his own optional moves, so "While you wait" is there; End is not under it.
		expect(ownMoves(html)).toContain('While you wait');
		expect(ownMoves(html)).not.toContain('End the event');
		expect(html).not.toContain('End the event');
	});
});

describe('"While you wait": a viewer\'s own optional moves below a copy', () => {
	// carol took a Mar and holds an IOU over the host: she may call it in while the game waits on someone else.
	const IOU = { outcomes: { [HOST]: 'host', [BOB]: 'opt_out', [CAROL]: 'mar' }, guestIOUs: [CAROL] };

	it('opens with "While you wait" over the step as the game would word it, not "Your move"', () => {
		const html = draw({ viewer: CAROL, copyOf: BOB, ...IOU });
		const below = ownMoves(html);
		expect(below).not.toBeNull();
		expect(below).toMatch(/<span class="who-you[^"]*">While you wait<\/span>/);
		expect(below).toContain('The festivity');
		expect(textOf(below!)).toContain('Your hold over the host');
		expect(below).not.toContain('Your move');
		expect(below).not.toContain('sub-heading');
		expect(below).not.toContain('End the event');
	});

	it('is drawn in normal colours, not greyed with the copy', () => {
		expect(draw({ viewer: CAROL, copyOf: BOB, ...IOU })).toMatch(/<div data-watching="off" class="own-moves[^"]*">/);
	});

	it('speaks to the viewer as "you" on their own move below a copy, and names them above it', () => {
		// The host owes a pending Mar while the game waits on bob: the copy is bob's screen, and the
		// Mar below it is the host's own.
		const mine = draw({ viewer: HOST, copyOf: BOB, unchosenHostMars: [BOB] });
		expect(textOf(ownMoves(mine)!)).toContain('Your Mar');
		// Anyone else watching the host's copy reads the host's name in that heading.
		const theirs = draw({ viewer: CAROL, copyOf: HOST, unchosenHostMars: [BOB] });
		expect(textOf(theirs)).toContain("alice's Mar");
		expect(textOf(theirs)).not.toContain('Your Mar');
	});

	it('names the guest over their hold on the host in a watcher’s copy', () => {
		const copy = textOf(draw({ viewer: BOB, copyOf: CAROL, ...IOU }));
		expect(copy).toContain("carol's hold over the host");
		expect(copy).not.toContain('Your hold over the host');
	});

	it('is not drawn at all when the viewer has no move: no empty "While you wait"', () => {
		// bob watches the host's copy with nothing of his own: no block, no heading.
		const html = draw({ viewer: BOB, copyOf: HOST, ...IOU, guestIOUs: [CAROL] });
		expect(ownMoves(html)).toBeNull();
		expect(html).not.toContain('While you wait');
	});
});

// The guest list's "(you)" marks the READER (design principle 10, owner 2026-12-24): nobody in a copy,
// where the watched guest is drawn and the watcher is not them. The copy names carol, not "you".
describe('the guest list\'s "(you)" marks the reader, so a watcher\'s copy marks nobody', () => {
	it("a copy of carol's screen marks no guest (you), and keeps the host's (host)", () => {
		const copy = textOf(draw({ viewer: BOB, copyOf: CAROL }));
		expect(copy).not.toContain('(you)');
		expect(copy).toContain('(host)');
	});

	it("carol's own screen marks her once, beside her own name", () => {
		const own = textOf(draw({ viewer: CAROL }));
		expect(own.match(/\(you\)/g)).toHaveLength(1);
		expect(own).toContain('carol (you)');
	});
});

describe("End the event's own click guard", () => {
	it('does nothing inside a copy, behind copyGuard (every panel keeps its own guard too)', () => {
		const src = readFileSync(join(__dirname, 'HostFestivityPanel.svelte'), 'utf8');
		expect(src).toMatch(/async function onEndEvent\(\) \{[^}]*ctx\.copy\) return;/s);
	});
});
