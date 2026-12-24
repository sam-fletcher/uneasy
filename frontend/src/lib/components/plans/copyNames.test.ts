import { beforeAll, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LazyPlanPanel from './LazyPlanPanel.svelte';
import { loadPanel } from './registry';
import { copyContext } from '#lib/plans/copyContext.js';
import { playerColor } from '#lib/playerColor.js';
import { NAME, PLAYERS, SEAT, SEATS, textOf, withDemand, screenOf, type Seat } from './standInFixture';
import type { PlanContext } from './types';

// Design principle 10, the worked case of 2026-12-24: in a watcher's copy, a line about whose
// something is names the player, never "you" or "your". The screen is drawn AS the actor, so the
// name is drawn even when it is theirs, and even when it is the person watching. Rendered through
// the real plan root (LazyPlanPanel), which is what says a screen is a copy.

const PLAN_ID = 9;

beforeAll(async () => {
	await loadPanel('spread_propaganda');
});

/** Ravi's Spread Propaganda after a mar, at the step "give up a peer". */
const plan = {
	id: PLAN_ID,
	plan_type: 'spread_propaganda',
	status: 'resolving',
	preparer_id: SEAT.preparer,
	preparation_notes: 'x',
	resolution_data: JSON.stringify({
		spread_propaganda: { pre_roll_done: true },
		make_mar_choices: [{ option: 'give_peer' }],
		choice_submitted: true,
	}),
};

/** The panel as `viewer` is drawn it: their own screen, or a copy of `actor`'s. */
function screen(viewer: Seat, o: { actor?: Seat; demand?: boolean; outer?: ReturnType<typeof screenOf> } = {}) {
	const ctx = copyContext(
		{
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan, ...(o.demand ? withDemand(PLAN_ID) : [])],
			assets: [],
			players: PLAYERS,
			rankings: [],
			currentPlayerID: viewer,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: 'mar',
			activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result: 1, difficulty: 2 },
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as unknown as PlanContext,
		o.actor == null || o.actor === viewer ? null : o.actor,
	);
	return render(LazyPlanPanel, {
		context: o.outer,
		props: { planType: 'spread_propaganda', ctx, plan: plan as never, mode: 'resolve' },
	}).body;
}

const fact = (whose: string) => `A peer leaves ${whose} retinue. Hand it to another player.`;
const PREPARERS = `${NAME[SEAT.preparer]}'s`;

/** The preparer's name as a name in a sentence is drawn today: their colour, no shape. */
const nameSpan = (html: string) => {
	const span = html.match(
		new RegExp(`<span class="player-name[^>]*>[^<]*(<!--[^>]*-->)*ravi[^<]*(<!--[^>]*-->)*</span>`),
	);
	if (!span) throw new Error('no name span for ravi');
	return span[0];
};

describe('giving up a peer, from every seat', () => {
	it('says "your" on the preparer\'s own screen', () => {
		expect(textOf(screen(SEAT.preparer))).toContain(fact('your'));
	});

	it.each(SEATS.filter((s) => s !== SEAT.preparer))("names the preparer on seat %i's copy of it", (viewer) => {
		const t = textOf(screen(viewer, { actor: SEAT.preparer }));
		expect(t).toContain(fact(PREPARERS));
		expect(t).not.toMatch(/\byour\b/);
	});

	it("names them on the stand-in's own screen, and on the preparer's copy of that screen", () => {
		expect(textOf(screen(SEAT.standIn, { demand: true }))).toContain(fact(PREPARERS));
		// The player the line names, watching: "your" would be the wrong "you" next to the stand-in's.
		expect(textOf(screen(SEAT.preparer, { actor: SEAT.standIn, demand: true }))).toContain(fact(PREPARERS));
		expect(textOf(screen(SEAT.keeper, { actor: SEAT.standIn, demand: true }))).toContain(fact(PREPARERS));
	});

	it("draws the name with the colour a name has on the actor's own screen", () => {
		const onStandIns = nameSpan(screen(SEAT.standIn, { demand: true }));
		const onCopy = nameSpan(screen(SEAT.other, { actor: SEAT.preparer }));
		expect(onCopy).toBe(onStandIns);
		expect(onCopy).toContain(`--player-name-color: ${playerColor(PLAYERS[0])}`);
	});

	it('follows its own plan root inside another screen: a panel in a copy, and a live one', () => {
		// A takeover or the war drawer mounts a panel inside a page that has its own screen player.
		const inCopy = screen(SEAT.other, { actor: SEAT.preparer, outer: screenOf(SEAT.other) });
		expect(textOf(inCopy)).toContain(fact(PREPARERS));
		const live = screen(SEAT.preparer, { outer: screenOf(SEAT.other, true) });
		expect(textOf(live)).toContain(fact('your'));
	});
});
