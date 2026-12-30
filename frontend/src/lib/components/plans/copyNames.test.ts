import { beforeAll, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import AnswerQuestion from './seek/AnswerQuestion.svelte';
import SeekPreRoll from './seek/PreRoll.svelte';
import PropagandaPreRoll from './propaganda/PreRoll.svelte';
import Amend from './decree/Amend.svelte';
import SetupPhase from './duel/SetupPhase.svelte';
import ChallengeBanner from './festivity/ChallengeBanner.svelte';
import InsistFlow from './festivity/InsistFlow.svelte';
import MarStep from './histories/MarStep.svelte';
import BattleCostForm from './war/BattleCostForm.svelte';
import MainCharacterChoicePanel from '../MainCharacterChoicePanel.svelte';
import { namesUnwrapped } from '#lib/testing/html.js';
import LazyPlanPanel from './LazyPlanPanel.svelte';
import { loadPanel } from './registry';
import { copyContext } from '#lib/plans/copyContext.js';
import { playerColor } from '#lib/players/playerColor.js';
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

// The sentences that had "you" or "your" typed into them (2026-12-24). Each is drawn twice from the
// same seat: on that player's own screen, where it keeps its words, and in a watcher's copy of it,
// where what says whose something is names them and an instruction keeps its "you".
describe('a typed "you" about whose something is', () => {
	const asset = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
		id,
		name,
		owner_id: SEAT.preparer,
		asset_type: 'peer',
		is_main_character: false,
		is_destroyed: false,
		is_leveraged: false,
		secret_count: 0,
		marginalia: [],
		...extra,
	});
	const MAIN = asset(1, 'Merrow', { is_main_character: true });
	const SPARE = asset(2, 'Vell');
	const noop = () => {};

	const ctxFor = (actor: Seat, copy: boolean) => ({
		gameID: 1,
		players: PLAYERS,
		assets: [],
		plans: [],
		rankings: [],
		currentPlayerID: actor,
		viewerID: copy ? SEAT.keeper : actor,
		copy,
		onPlansChanged: noop,
		onRollCreated: noop,
	});

	/** The words `component` draws for `actor`: on their own screen, or in a watcher's copy of it. */
	function words(component: unknown, actor: Seat, copy: boolean, props: (ctx: unknown) => object): string {
		const html = render(component as Component<Record<string, unknown>>, {
			context: screenOf(actor, copy),
			props: props(ctxFor(actor, copy)) as Record<string, unknown>,
		}).body;
		return textOf(namesUnwrapped(html))
			.replace(/\s+/g, ' ')
			.replace(/&#39;|&#x27;/g, "'");
	}

	const duel =
		(assets: unknown[], champion: number | null = null) =>
		() => ({
			plan: { id: PLAN_ID },
			duelRes: { duelType: 'arms', phase: 'setup', prepChampID: champion, targChampID: null },
			players: PLAYERS,
			assets,
			currentPlayerID: SEAT.preparer,
			amParticipant: true,
			amPreparer: true,
			amTarget: false,
			myEsteemRank: 5,
			myStakes: [],
			onPlansChanged: noop,
			onRefresh: noop,
		});

	type Case = {
		name: string;
		component: unknown;
		actor?: Seat;
		props: (ctx: unknown) => object;
		/** Each line as [the player's own screen, a watcher's copy of it]. */
		lines: [string, string][];
	};

	const CASES: Case[] = [
		{
			name: 'a Seek Answers question, with the veto split in two',
			component: AnswerQuestion,
			actor: SEAT.other,
			props: (ctx) => ({
				ctx,
				plan: { id: PLAN_ID, preparer_id: SEAT.preparer },
				scene: { totalOwed: 1, aqRemaining: 1 },
				pendingQuestion: { question: 'Why?', target_id: SEAT.other, vetoable: true },
				drafts: { answerText: '' },
			}),
			lines: [
				['A question for you', 'A question for kit'],
				[
					"You outrank ravi on knowledge, so you may veto this first question — they'll have to ask another.",
					'kit outranks ravi on knowledge. You may veto this first question, and ravi will have to ask another.',
				],
			],
		},
		{
			name: "the last amender's turn",
			component: Amend,
			props: (ctx) => ({
				ctx,
				plan: { id: PLAN_ID },
				scene: { myAmendTurn: true, amendmentsRemaining: 1, nextAmender: SEAT.preparer, lawText: 'No armies.' },
				reportFor: () => noop,
			}),
			lines: [
				['The next council member amends your version.', "The next council member amends ravi's version."],
				['You are the last amender:', 'ravi is the last amender:'],
			],
		},
		{
			name: 'a duellist with only their main character',
			component: SetupPhase,
			props: duel([MAIN]),
			lines: [
				['Who fights for you', 'Who fights for ravi'],
				['You have no other peer to send in your stead.', 'ravi has no other peer to send in their stead.'],
			],
		},
		{
			name: 'a duellist who has sent a champion',
			component: SetupPhase,
			props: duel([MAIN, SPARE], SPARE.id),
			lines: [['Vell fights for you.', 'Vell fights for ravi.']],
		},
		{
			name: 'a duellist with nothing to send or stake',
			component: SetupPhase,
			props: duel([]),
			lines: [
				['You have no peer to put forward in this duel.', 'ravi has no peer to put forward in this duel.'],
				[
					'You have no assets available to stake, so you cannot answer this duel.',
					'ravi has no assets available to stake, and cannot answer this duel.',
				],
			],
		},
		{
			name: 'a challenge that cannot be declined',
			component: ChallengeBanner,
			props: () => ({
				planID: PLAN_ID,
				challenge: { challenger_id: SEAT.other, target_id: SEAT.preparer },
				players: PLAYERS,
				currentPlayerID: SEAT.preparer,
				mustAccept: true,
				onPlansChanged: noop,
			}),
			lines: [
				[
					"You must accept any duel challenge during this event, so you can't decline.",
					"ravi must accept any duel challenge during this event, so they can't decline.",
				],
			],
		},
		{
			name: 'a cost of battle paid with nothing left to tear',
			component: BattleCostForm,
			props: () => ({
				mode: 'cost',
				opponents: [SEAT.other],
				players: PLAYERS,
				payerID: SEAT.preparer,
				marginaliaAssets: [],
				unleveraged: [],
				allowPeace: true,
				allowSurrender: true,
				liveAssetCount: 2,
				onSubmit: noop,
			}),
			lines: [
				['You have no intact marginalia.', 'ravi has no intact marginalia.'],
				['After this payment you surrender:', 'After this payment ravi surrenders:'],
			],
		},
		{
			name: "a guest's one insist",
			component: InsistFlow,
			props: () => ({ plan: { id: PLAN_ID }, players: PLAYERS, playerID: SEAT.preparer, onPlansChanged: noop }),
			lines: [['You only get one, so pick your moment.', 'ravi only gets one. Pick your moment.']],
		},
		{
			// The copy is the stand-in's while the wrap is owed to them, their own pick already in.
			name: "a stand-in's submitted Chronicle Histories pick",
			component: MarStep,
			actor: SEAT.standIn,
			props: (ctx) => ({
				ctx,
				plan: { id: PLAN_ID },
				scene: { myMarSubmitted: true, marEntries: [], steps: [], amChoiceActor: false },
			}),
			lines: [['Your choice has been submitted.', "sol's choice has been submitted."]],
		},
		{
			name: "Seek Answers' research, and the note it starts from",
			component: SeekPreRoll,
			props: (ctx) => ({
				ctx,
				plan: { id: PLAN_ID, preparation_notes: 'Old books.' },
				scene: { isPreparer: true },
			}),
			lines: [
				['Your research', "ravi's research"],
				['Starts from your preparation note', "Starts from ravi's preparation note"],
			],
		},
		{
			name: 'an answer to propaganda',
			component: PropagandaPreRoll,
			props: (ctx) => ({
				ctx,
				plan: { id: PLAN_ID, preparation_notes: '' },
				scene: { isPreparer: true, isCounter: true, parentStatus: 'resolved' },
			}),
			lines: [['You interfered, and the plan marred.', 'ravi interfered, and the plan marred.']],
		},
	];

	it.each(CASES)('$name', ({ component, actor = SEAT.preparer, props, lines }) => {
		const own = words(component, actor, false, props);
		const copy = words(component, actor, true, props);
		for (const [mine, theirs] of lines) {
			expect(own).toContain(mine);
			expect(copy).toContain(theirs);
			expect(copy).not.toContain(mine);
		}
	});

	// What the copied player is told to do keeps its "you" (design principle 10).
	it('leaves an instruction as it is', () => {
		const counter = CASES.find((c) => c.name === 'an answer to propaganda')!;
		expect(words(counter.component, SEAT.preparer, true, counter.props)).toContain(
			"Summarize the message you want the public to take from your own propaganda and describe how you're spreading it",
		);
	});

	// This screen has no plan root above it, so it is told it is a copy by its own flag.
	it('the new-main-character screen names them in a copy, and says "you" on their own', () => {
		const draw = (copy: boolean) =>
			textOf(
				namesUnwrapped(
					render(MainCharacterChoicePanel, {
						props: {
							gameID: 1,
							assets: [],
							players: PLAYERS as never,
							currentPlayerID: SEAT.preparer,
							actingPlayerIDs: [SEAT.preparer],
							copy,
						},
					}).body,
				),
			).replace(/\s+/g, ' ');
		expect(draw(false)).toContain('Your main character is no longer yours');
		expect(draw(false)).toContain('the upheaval costs you: all of your assets');
		expect(draw(true)).toContain(
			'ravi has lost their main character: taken, traded away or destroyed. Everyone needs one before play goes on, so the table is waiting on ravi. The log says what happened to them.',
		);
		expect(draw(true)).toContain(
			'ravi has no peers left to promote. You may conscript a brand new character — but the upheaval costs ravi: all of their assets',
		);
		expect(draw(true)).not.toContain('Your main character');
	});
});
