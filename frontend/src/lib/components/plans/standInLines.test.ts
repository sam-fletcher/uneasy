import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import ExchangeCourtiersPanel from './ExchangeCourtiersPanel.svelte';
import MakeDemandsPanel from './MakeDemandsPanel.svelte';
import RollPhase from './duel/RollPhase.svelte';
import ChronicleHistoriesPanel from './ChronicleHistoriesPanel.svelte';
import HostFestivityPanel from './HostFestivityPanel.svelte';
import MakeIntroductionsPanel from './MakeIntroductionsPanel.svelte';
import SeekAnswersPanel from './SeekAnswersPanel.svelte';
import SpreadRumorsPanel from './SpreadRumorsPanel.svelte';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import SpreadPropagandaPanel from './SpreadPropagandaPanel.svelte';
import DemandLine from './demand/DemandLine.svelte';
import { liaiseSeats, clStateOf } from './liaise/shared';
import RevealSecret from './seek/RevealSecret.svelte';
import { SeekDrafts } from './seek/drafts.svelte';
import { seekScene } from './seek/shared';
import ShareHint from './liaise/ShareHint.svelte';
import ThingsWeShare from './liaise/ThingsWeShare.svelte';
import BuffetTabs from './shared/BuffetTabs.svelte';
import type { BuffetTab } from './shared/Buffet.svelte';
import { EC_BUFFET_TABS } from './courtiers/shared';
import { BUFFET_TABS as HISTORIES_BUFFET_TABS } from './histories/shared';
import SecretsWeKeep from './liaise/SecretsWeKeep.svelte';
import TogetherAtLast from './liaise/TogetherAtLast.svelte';
import WhenWillISeeYouAgain from './liaise/WhenWillISeeYouAgain.svelte';
import HostPendingMar from './festivity/HostPendingMar.svelte';
import { MAKE_OPTIONS, planActors, resolutionActorID } from './shared';
import { NAME, PLAYERS, SEAT, SEATS, textOf, withDemand, type Seat, screenOf } from './standInFixture';
import type { PlanContext } from './types';
import { copyContext } from '#lib/plans/copyContext.js';
import { hostMakeDraft, hostMarDraft } from '#lib/plans/festivityDraft.svelte.js';
import { SECRET_COUNTS_KEY } from '#lib/assets/secretCountsContext.js';

// Lines that name who acts or who receives, from every seat, with a Make Demands that
// split the two redirects between two different players (`standInFixture.ts`). Each
// one was wrong once for a seat nobody rendered: "you" said to a stand-in for the
// preparer, or "the preparer" said where a keep_assets winner receives.

const PLAN_ID = 9;
const peer = (id: number, name: string, owner_id: number) => ({
	id,
	name,
	owner_id,
	asset_type: 'peer',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [] as unknown[],
});

function ctxFor(plan: Record<string, unknown>, seat: Seat, extra: Record<string, unknown> = {}): PlanContext {
	const {
		demand = true,
		copyOf,
		...rest
	} = extra as { demand?: boolean | Parameters<typeof withDemand>[1]; copyOf?: number };
	return copyContext(
		{
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])] as never,
			assets: [peer(5, 'Lord Vane', SEAT.other), peer(6, 'Dame Orr', SEAT.preparer)] as never,
			players: PLAYERS as never,
			rankings: [],
			currentPlayerID: seat,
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
			...rest,
		} as PlanContext,
		copyOf ?? null,
	);
}

function panelHTML(
	component: Component<any>,
	planType: string,
	resolution: Record<string, unknown>,
	seat: Seat,
	extra: Record<string, unknown> = {},
	planExtra: Record<string, unknown> = {},
): string {
	const plan = {
		id: PLAN_ID,
		plan_type: planType,
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		resolution_data: JSON.stringify(resolution),
		...planExtra,
	};
	const ctx = ctxFor(plan, seat, extra);
	return render(component, {
		context: screenOf(ctx.currentPlayerID, ctx.copy),
		props: { ctx, plan: plan as never, mode: 'resolve' },
	}).body;
}

function panel(
	component: Component<any>,
	planType: string,
	resolution: Record<string, unknown>,
	seat: Seat,
	extra: Record<string, unknown> = {},
	planExtra: Record<string, unknown> = {},
): string {
	return textOf(panelHTML(component, planType, resolution, seat, extra, planExtra));
}

const made = (outcome: 'make' | 'mar') => ({
	rollOutcome: outcome,
	activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result: 1, difficulty: 2 },
});

describe('planActors', () => {
	const plan = { id: PLAN_ID, preparer_id: SEAT.preparer } as never;

	it('is the preparer for both when nothing is demanded', () => {
		expect(planActors(plan, [plan])).toEqual({ deciderID: SEAT.preparer, recipientID: SEAT.preparer });
	});

	it('splits the decider from the recipient when the demand hands them to two players', () => {
		expect(planActors(plan, [plan, ...withDemand(PLAN_ID)] as never)).toEqual({
			deciderID: SEAT.standIn,
			recipientID: SEAT.keeper,
		});
	});

	it('keeps each redirect apart: the preparer may hold one and not the other', () => {
		const keepsAssets = planActors(plan, [plan, ...withDemand(PLAN_ID, { keepAssets: SEAT.preparer })] as never);
		expect(keepsAssets).toEqual({ deciderID: SEAT.standIn, recipientID: SEAT.preparer });
		const performsSteps = planActors(plan, [plan, ...withDemand(PLAN_ID, { performSteps: SEAT.preparer })] as never);
		expect(performsSteps).toEqual({ deciderID: SEAT.preparer, recipientID: SEAT.keeper });
	});

	it('ignores a demand that has not been made, as the server does', () => {
		const pending = withDemand(PLAN_ID).map((d) => ({ ...d, status: 'resolving' }));
		expect(planActors(plan, [plan, ...pending] as never)).toEqual({
			deciderID: SEAT.preparer,
			recipientID: SEAT.preparer,
		});
	});

	it('agrees with resolutionActorID, which every panel already gates its forms on', () => {
		const all = [plan, ...withDemand(PLAN_ID)] as never;
		expect(resolutionActorID(plan, all)).toBe(planActors(plan, all).deciderID);
	});
});

// The demand's own narration (before its roll) is the demander's. No demand can be drafted on another
// demand, so a Make Demands plan never has a stand-in and `planActors` answers "the preparer" for it
// from every seat; the form is theirs alone, and every other seat's draw of it is a copy of theirs.
describe('Make Demands, who narrates the demand', () => {
	const narration = (seat: Seat, copyOf?: Seat) =>
		panel(MakeDemandsPanel, 'make_demands', {}, seat, { demand: false, copyOf }, { targeted_plan_id: 8 });

	it("is the demander's alone: planActors never hands it to anyone else", () => {
		const demand = { id: PLAN_ID, plan_type: 'make_demands', preparer_id: SEAT.preparer } as never;
		expect(planActors(demand, [demand] as never).deciderID).toBe(SEAT.preparer);
	});

	it("draws the form for the demander and nothing for anyone else's own screen", () => {
		expect(narration(SEAT.preparer)).toContain('Explain why your character wants this');
		for (const seat of SEATS.filter((s) => s !== SEAT.preparer)) {
			expect(narration(seat), NAME[seat]).not.toContain('Explain why your character wants this');
		}
	});

	it("is the demander's own screen, word for word, for every other seat's copy", () => {
		for (const seat of SEATS.filter((s) => s !== SEAT.preparer)) {
			expect(narration(seat, SEAT.preparer), NAME[seat]).toBe(narration(SEAT.preparer));
		}
	});
});

describe('Exchange Courtiers, a make', () => {
	const make = (seat: Seat, extra: Record<string, unknown> = {}) =>
		panel(
			ExchangeCourtiersPanel,
			'exchange_courtiers',
			{ exchange_courtiers: { fair_trade_asset_id: 6, fair_trade_accepted: false } },
			seat,
			{ ...made('make'), ...extra },
			{ target_player_id: SEAT.other, target_asset_id: 5 },
		);

	it.each(SEATS)('says the preparer beat the difficulty, and "you" only to the preparer (seat %i)', (seat) => {
		const t = make(seat);
		if (seat === SEAT.preparer) expect(t).toContain('You beat the difficulty');
		else expect(t).toContain(`${NAME[SEAT.preparer]} beat the difficulty`);
		expect(t).not.toContain(`${NAME[SEAT.standIn]} beat the difficulty`);
	});

	it('tells the stand-in whose assets the Messy break lands on, not "your"', () => {
		expect(make(SEAT.standIn)).toContain(`The target will break one of ${NAME[SEAT.preparer]}'s assets.`);
		expect(make(SEAT.standIn)).not.toContain('one of your assets');
		expect(make(SEAT.preparer, { demand: false })).toContain('The target will break one of your assets.');
	});

	it.each(SEATS)('sends the targeted peer to the keep-assets winner, whoever is reading (seat %i)', (seat) => {
		const t = make(seat);
		expect(t).toContain(seat === SEAT.keeper ? 'transferred to you' : `transferred to ${NAME[SEAT.keeper]}`);
		expect(t).not.toContain(`transferred to ${NAME[SEAT.preparer]}`);
	});

	it.each(SEATS)(
		'names the keep-assets winner, not the preparer, in the stakes while the roll is open (seat %i)',
		(seat) => {
			const t = make(seat, { rollActive: true, rollOutcome: null, activeRoll: null });
			expect(t).toContain(`On a make: ${NAME[SEAT.keeper]} takes Lord Vane.`);
			expect(t).not.toContain(`On a make: ${NAME[SEAT.preparer]} takes`);
		},
	);

	it('still names the preparer when nobody holds keep-assets', () => {
		const t = make(SEAT.other, { demand: false, rollActive: true, rollOutcome: null, activeRoll: null });
		expect(t).toContain(`On a make: ${NAME[SEAT.preparer]} takes Lord Vane.`);
	});
});

/** The placeholder of the box that names the new asset, from the raw markup. */
const namePlaceholder = (html: string) => html.match(/placeholder="(Name (?:your|the) new [a-z]+ asset…)"/)?.[1];

describe('Propose Decree, the resource the law creates', () => {
	const enact = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
		panel(
			ProposeDecreePanel,
			'propose_decree',
			{
				propose_decree: {
					signatory_id: SEAT.other,
					signatory_player_ids: [SEAT.preparer, SEAT.other],
					debate_started: true,
					outcome: 'make',
					addendum_placed: true,
				},
			},
			seat,
			{ ...made('make'), demand },
		);

	it('tells the stand-in who the resource is for, never "you"', () => {
		const t = enact(SEAT.standIn, {});
		expect(t).toContain(`Name the resource it creates for ${NAME[SEAT.keeper]}.`);
		expect(t).not.toContain('creates for you');
	});

	it('says "you" to the stand-in only when they also receive it', () => {
		expect(enact(SEAT.standIn, { keepAssets: SEAT.standIn })).toContain('Name the resource it creates for you.');
	});

	it('names the preparer, to a stand-in who does not hold keep-assets, when the preparer does', () => {
		expect(enact(SEAT.standIn, { keepAssets: SEAT.preparer })).toContain(
			`Name the resource it creates for ${NAME[SEAT.preparer]}.`,
		);
	});

	// The box that names the resource says whose it is: "your" only where the player is the one who gets
	// it, and "the" where it goes to someone else (DECISIONS, Screen anatomy, "Laws and rumors explained").
	describe('the naming box', () => {
		const html = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
			panelHTML(
				ProposeDecreePanel,
				'propose_decree',
				{
					propose_decree: {
						signatory_id: SEAT.other,
						signatory_player_ids: [SEAT.preparer, SEAT.other],
						debate_started: true,
						outcome: 'make',
						addendum_placed: true,
					},
				},
				seat,
				{ ...made('make'), demand },
			);

		it('says "your new resource asset" to the preparer, who gets the resource', () => {
			expect(namePlaceholder(html(SEAT.preparer, false))).toBe('Name your new resource asset…');
		});

		it('says "the new resource asset" to a stand-in naming one that goes to someone else', () => {
			expect(namePlaceholder(html(SEAT.standIn, {}))).toBe('Name the new resource asset…');
			expect(namePlaceholder(html(SEAT.standIn, { keepAssets: SEAT.preparer }))).toBe('Name the new resource asset…');
		});

		it('says "your" to a stand-in who also keeps the assets', () => {
			expect(namePlaceholder(html(SEAT.standIn, { keepAssets: SEAT.standIn }))).toBe('Name your new resource asset…');
		});
	});

	it.each([SEAT.preparer, SEAT.keeper, SEAT.other] as const)(
		'shows no enactment form to a player who is not the stand-in (seat %i)',
		(seat) => {
			expect(enact(seat, {})).not.toContain('Name the resource');
		},
	);
});

describe('Spread Propaganda, who picks', () => {
	const mar = (seat: Seat) =>
		panel(
			SpreadPropagandaPanel,
			'spread_propaganda',
			{ spread_propaganda: { pre_roll_done: true } },
			seat,
			made('mar'),
		);

	it.each(SEATS)(
		'names the stand-in as the one who picks the preparer\'s mar, and says "you" only to them (seat %i)',
		(seat) => {
			const t = mar(seat);
			if (seat === SEAT.standIn) {
				expect(t).toContain('Pick options equal to');
			} else {
				expect(t).toContain(`${NAME[SEAT.standIn]} picks options equal to`);
				expect(t).not.toContain('Pick options equal to');
			}
			expect(t).not.toContain(`${NAME[SEAT.preparer]} picks options`);
		},
	);
});

describe("Host Festivity, who drives the host's steps", () => {
	// The panel subscribes to window events, and only the destroy half runs on the server.
	beforeAll(() => vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} }));

	// Every guest has settled, so the event is endable and the host may wind it down (End is drawn only then).
	// The host has earned one make, for hosting, and has not taken it: the stand-in, not the host, ends the event.
	const event = (seat: Seat, demand: boolean = true) =>
		panel(
			HostFestivityPanel,
			'host_festivity',
			{
				festivity: {
					outcomes: { [SEAT.preparer]: 'host', [SEAT.standIn]: 'make', [SEAT.keeper]: 'make', [SEAT.other]: 'make' },
				},
			},
			seat,
			{ demand },
		);

	it("gives the stand-in the host's controls and names the host as the owner of what they forfeit", () => {
		const t = event(SEAT.standIn);
		expect(t).toContain('End the event');
		expect(t).toContain(`${NAME[SEAT.preparer]}'s extra Makes`);
		expect(t).toContain(`Ending now forfeits ${NAME[SEAT.preparer]}'s 1 unclaimed Make`);
	});

	it.each([SEAT.preparer, SEAT.keeper, SEAT.other] as const)(
		"gives no one else the host's controls (seat %i)",
		(seat) => {
			const t = event(seat);
			expect(t).not.toContain('End the event');
			expect(t).not.toContain('extra Makes');
		},
	);

	it('gives the host their own, in the second person, when nothing is demanded', () => {
		const t = event(SEAT.preparer, false);
		expect(t).toContain('Your extra Makes');
		expect(t).toContain('Ending now forfeits your 1 unclaimed Make');
	});

	it('reads the host\'s duel refusal to a stand-in as the host\'s, never "you" about the preparer', () => {
		const t = panel(
			HostFestivityPanel,
			'host_festivity',
			{
				festivity: {
					outcomes: { [SEAT.preparer]: 'host' },
					availability: {
						challenger: {
							[SEAT.preparer]: { unavailable: true, reason: 'Nothing to stake, so no duel can be called' },
						},
					},
				},
			},
			SEAT.standIn,
			{ demand: true },
		);
		expect(t).toContain('Propose a duel — Nothing to stake, so no duel can be called.');
	});
});

describe('Host Festivity, the peer the host introduces', () => {
	beforeAll(() => vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} }));
	afterEach(() => {
		hostMakeDraft.picked = null;
	});

	// The host has earned one make and is introducing a peer. The server gives that peer to the plan's
	// asset recipient (hfAssetOwnerFor), which a made Make Demands moves to its keep-assets winner.
	const html = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) => {
		hostMakeDraft.picked = 'introduce_peer';
		return panelHTML(
			HostFestivityPanel,
			'host_festivity',
			{
				festivity: {
					outcomes: { [SEAT.preparer]: 'host', [SEAT.standIn]: 'make', [SEAT.keeper]: 'make', [SEAT.other]: 'make' },
				},
			},
			seat,
			{ demand },
		);
	};

	it('says "your" to a host whose peer is theirs', () => {
		expect(namePlaceholder(html(SEAT.preparer, false))).toBe('Name your new peer asset…');
	});

	it('says "the" to a stand-in naming a peer for the keep-assets winner', () => {
		expect(namePlaceholder(html(SEAT.standIn, true))).toBe('Name the new peer asset…');
	});

	it('says "your" to a stand-in who also keeps the assets', () => {
		expect(namePlaceholder(html(SEAT.standIn, { keepAssets: SEAT.standIn }))).toBe('Name your new peer asset…');
	});

	// Below a watcher's copy, "While you wait" draws the VIEWER's own moves, but the context's
	// currentPlayerID is the watched player. The word must follow the viewer: the one these moves are
	// worked out for. `watched` is a guest still to act, whose screen the copy is of.
	const copyHtml = (viewer: Seat, demand: Parameters<typeof withDemand>[1] | boolean, watched: Seat) => {
		hostMakeDraft.picked = 'introduce_peer';
		const outcomes: Record<number, string> = {
			[SEAT.preparer]: 'host',
			[SEAT.standIn]: 'make',
			[SEAT.keeper]: 'make',
			[SEAT.other]: 'make',
		};
		delete outcomes[watched];
		return panelHTML(HostFestivityPanel, 'host_festivity', { festivity: { outcomes } }, viewer, {
			demand,
			copyOf: watched,
		});
	};

	// The pickers in those moves mark an at-risk card only on the screen's own player, so the screen
	// below the copy must be the viewer's: the host's peer with no note is one of their own.
	it("marks the host's own at-risk peer in their own moves below a copy", () => {
		hostMarDraft.picked = 'disagreement';
		const h = panelHTML(
			HostFestivityPanel,
			'host_festivity',
			{ festivity: { outcomes: { [SEAT.preparer]: 'host' }, unchosen_host_mars: [SEAT.keeper] } },
			SEAT.preparer,
			{ demand: false, copyOf: SEAT.other },
		);
		hostMarDraft.picked = null;
		expect(h).toContain('While you wait');
		expect(h).toContain('at-risk');
	});

	it('says "your" to the plain host in their own moves below a copy of a guest', () => {
		const h = copyHtml(SEAT.preparer, false, SEAT.other);
		expect(h).toContain('While you wait');
		expect(namePlaceholder(h)).toBe('Name your new peer asset…');
	});

	it('says "your" to a stand-in who keeps the assets, below a copy of a guest', () => {
		const h = copyHtml(SEAT.standIn, { keepAssets: SEAT.standIn }, SEAT.other);
		expect(namePlaceholder(h)).toBe('Name your new peer asset…');
	});

	it('says "the" to a stand-in below a copy of the keep-assets winner', () => {
		const h = copyHtml(SEAT.standIn, true, SEAT.keeper);
		expect(namePlaceholder(h)).toBe('Name the new peer asset…');
	});
});

describe('Clandestinely Liaise, who receives the gift', () => {
	const plan = { id: PLAN_ID, plan_type: 'clandestinely_liaise', preparer_id: SEAT.preparer } as never;
	const cl = (extra: object = {}) =>
		clStateOf({
			...(plan as object),
			resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'things_we_share', ...extra } }),
		} as never);
	const seatsFor = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean = true) => {
		const ctx = ctxFor(plan as never, seat, { demand });
		return liaiseSeats(ctx, plan, cl());
	};

	it("is the keep-assets winner when the preparer's seat takes the gift, whoever fills that seat", () => {
		// The stand-in fills the preparer's seat; the gift goes to the keeper.
		expect(seatsFor(SEAT.standIn).giftRecipientID).toBe(SEAT.keeper);
		expect(seatsFor(SEAT.standIn, { keepAssets: SEAT.standIn }).giftRecipientID).toBe(SEAT.standIn);
	});

	it('is the preparer when nobody holds keep-assets', () => {
		expect(seatsFor(SEAT.preparer, false).giftRecipientID).toBe(SEAT.preparer);
	});

	it("is the partner for the partner's own take: only the preparer's gains are the demand's", () => {
		expect(seatsFor(SEAT.other).giftRecipientID).toBe(SEAT.other);
	});

	it("shows the stand-in's name on the preparer's seat of a die-face reveal, and each other seat's own", () => {
		// A reveal entry is keyed by seat; <SimultaneousRevealInput> draws the name of `name_id`.
		expect(seatsFor(SEAT.standIn).participants).toEqual([
			{ player_id: SEAT.preparer, name_id: SEAT.standIn },
			{ player_id: SEAT.other, name_id: SEAT.other },
		]);
		expect(seatsFor(SEAT.preparer, false).participants[0]).toEqual({
			player_id: SEAT.preparer,
			name_id: SEAT.preparer,
		});
	});

	it("seats the stand-in, not the preparer, in the preparer's seat", () => {
		expect(seatsFor(SEAT.standIn).preparerSeatHolder).toBe(SEAT.standIn);
		expect(seatsFor(SEAT.standIn).standingIn).toBe(true);
		// A preparer a demand locked out holds no seat: they are a watcher, and see a copy.
		expect(seatsFor(SEAT.preparer).mySeats).toEqual([]);
	});
});

describe("the demand's finished line", () => {
	// A record: it names who drew what, third person, the same on every screen (design principle 10).
	// The fixture's demander (the keeper) holds only the assets here; the stand-in's draw is not theirs.
	const line = () => {
		const target = {
			id: PLAN_ID,
			plan_type: 'spread_propaganda',
			status: 'resolving',
			preparer_id: SEAT.preparer,
			resolution_data: '{}',
		};
		return textOf(
			render(DemandLine, {
				props: { plan: target as never, plans: [target, ...withDemand(PLAN_ID)] as never, players: PLAYERS as never },
			}).body,
		);
	};

	it('says who made the demand and what they hold, with no "you"', () => {
		const t = line();
		expect(t).toContain(`${NAME[SEAT.keeper]}'s demand: ${NAME[SEAT.keeper]} keeps the assets`);
		expect(t).not.toMatch(/\byou\b/i);
	});
});

describe('Liaise, the line under a Things We Share option, from each seat', () => {
	const plan = { id: PLAN_ID, plan_type: 'clandestinely_liaise', preparer_id: SEAT.preparer } as never;
	const cl = clStateOf({
		...(plan as object),
		resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'things_we_share' } }),
	} as never);
	/** The real hint, fed what the real seats say about this viewer. */
	const hint = (seat: Seat, key: string, demand: Parameters<typeof withDemand>[1] | boolean = true, copy = false) => {
		const ctx = ctxFor(plan as never, seat, { demand });
		const seats = liaiseSeats(ctx, plan, cl);
		return textOf(
			render(ShareHint, {
				context: screenOf(seat, copy),
				props: {
					optionKey: key,
					base: 'Pick one of their assets',
					players: PLAYERS as never,
					seatID: seats.activeShareSeat,
					giftRecipientID: seats.giftRecipientID,
				},
			}).body,
		);
	};

	it('tells the stand-in the preparer learns and banks, and the keep-assets winner takes the gift', () => {
		expect(hint(SEAT.standIn, 'look_at_secret')).toBe(
			`Pick one of their assets — ${NAME[SEAT.preparer]} will learn its secrets.`,
		);
		expect(hint(SEAT.standIn, 'leverage_partner')).toBe(
			`Pick one of their assets; ${NAME[SEAT.preparer]} banks a die for a future roll.`,
		);
		expect(hint(SEAT.standIn, 'take_gift')).toBe(`Pick one of their assets — it transfers to ${NAME[SEAT.keeper]}.`);
	});

	it('says "you" to the stand-in only for the gift they themselves receive', () => {
		const t = hint(SEAT.standIn, 'take_gift', { keepAssets: SEAT.standIn });
		expect(t).toBe('Pick one of their assets — it transfers to you.');
		expect(hint(SEAT.standIn, 'look_at_secret', { keepAssets: SEAT.standIn })).not.toMatch(/\byou/);
	});

	it('says "you" to the partner for all three: their own seat takes the gift, learns and banks', () => {
		expect(hint(SEAT.other, 'look_at_secret')).toBe("Pick one of their assets — you'll learn its secrets.");
		expect(hint(SEAT.other, 'leverage_partner')).toBe('Pick one of their assets; you bank a die for a future roll.');
		expect(hint(SEAT.other, 'take_gift')).toBe('Pick one of their assets — it transfers to you.');
	});

	it('in a watcher\'s copy of that screen, names the partner instead of saying "you"', () => {
		const other = NAME[SEAT.other];
		expect(hint(SEAT.other, 'look_at_secret', true, true)).toBe(
			`Pick one of their assets — ${other} will learn its secrets.`,
		);
		expect(hint(SEAT.other, 'leverage_partner', true, true)).toBe(
			`Pick one of their assets; ${other} banks a die for a future roll.`,
		);
		expect(hint(SEAT.other, 'take_gift', true, true)).toBe(`Pick one of their assets — it transfers to ${other}.`);
	});

	it('says "you" to the preparer when nothing is demanded', () => {
		expect(hint(SEAT.preparer, 'look_at_secret', false)).toBe("Pick one of their assets — you'll learn its secrets.");
		expect(hint(SEAT.preparer, 'take_gift', false)).toBe('Pick one of their assets — it transfers to you.');
	});

	it('says nothing more for an option with no benefit to name', () => {
		expect(hint(SEAT.standIn, 'update_peer')).toBe('Pick one of their assets');
	});
});

describe("Seek Answers, what is the preparer's", () => {
	const rps = {
		id: 20,
		asset_type: 'resource',
		is_destroyed: false,
		is_main_character: false,
		is_leveraged: false,
		secret_count: 0,
	};
	const resource = {
		...rps,
		name: 'Salt Mine',
		owner_id: SEAT.preparer,
		marginalia: [{ id: 1, asset_id: 20, position: 1, text: 'rich', is_torn: false }],
	};
	// `committed`: the picks are in, so the mar's own penalty step is the open one. The roll fell 2
	// short and the preparer has one resource, so the penalty is capped at 1.
	const seek = (
		seat: Seat,
		outcome: 'make' | 'mar',
		demand: boolean,
		committed = false,
		{
			result = 1,
			required = 1,
			assets = [resource],
			flawed = [] as number[],
			copyOf = undefined as Seat | undefined,
		} = {},
	) =>
		panel(
			SeekAnswersPanel,
			'seek_answers',
			{
				seek_answers: {
					pre_roll_done: true,
					...(committed
						? {
								mar_self_flaws_required: required,
								mar_self_flaws_applied: flawed.length,
								flawed_resource_ids: flawed,
							}
						: {}),
				},
				...(committed ? { choice_submitted: true } : {}),
			},
			seat,
			{
				demand,
				copyOf,
				assets,
				rollOutcome: outcome,
				activeRoll: { id: 4, plan_id: PLAN_ID, status: 'resolved', result, difficulty: 3, adjusted_difficulty: 3 },
			},
		);

	it('says "your" about the preparer\'s dice and resources only to the preparer', () => {
		const t = seek(SEAT.preparer, 'mar', false, true);
		expect(t).toContain('Describe a flaw in your own resource assets');
		expect(t).toContain('The plan marred by 2, but only 1 of your resources can still be flawed.');
		expect(t).toContain('Break your resource');
	});

	it('names the preparer, not "you", to the stand-in who breaks their resources', () => {
		const t = seek(SEAT.standIn, 'mar', true, true);
		expect(t).toContain(`Describe a flaw in ${NAME[SEAT.preparer]}'s own resource assets`);
		expect(t).toContain(`only 1 of ${NAME[SEAT.preparer]}'s resources can still be flawed`);
		expect(t).toContain(`Break ${NAME[SEAT.preparer]}'s resource`);
		expect(t).not.toMatch(/\byour\b/);
	});

	it("says the same of the preparer's resources in a watcher's copy", () => {
		const t = seek(SEAT.other, 'mar', false, true, { copyOf: SEAT.preparer });
		expect(t).toContain(`only 1 of ${NAME[SEAT.preparer]}'s resources can still be flawed`);
	});

	const second = {
		...resource,
		id: 21,
		name: 'Tin Mine',
		marginalia: [{ ...resource.marginalia[0], id: 2, asset_id: 21 }],
	};

	it('asks for the whole shortfall when enough resources can be flawed', () => {
		const t = seek(SEAT.preparer, 'mar', false, true, { required: 2, assets: [resource, second] });
		expect(t).toContain('The plan marred by 2, so break 2 of your own resources.');
	});

	it('counts what can still be flawed after the first of two capped breaks', () => {
		const t = seek(SEAT.preparer, 'mar', false, true, {
			result: 0,
			required: 2,
			assets: [resource, second],
			flawed: [20],
		});
		expect(t).toContain('The plan marred by 3, but only 1 of your resources can still be flawed.');
	});

	it("calls the make's dice result the preparer's, not the stand-in's", () => {
		for (const t of [seek(SEAT.preparer, 'make', false), seek(SEAT.standIn, 'make', true)]) {
			expect(t).toContain('equal to the dice result');
		}
	});
});

describe("Spread Rumors, what is the preparer's", () => {
	const rumors = (seat: Seat, demand: boolean) =>
		panel(
			SpreadRumorsPanel,
			'spread_rumors',
			{ spread_rumors: { pre_roll_done: true, rumor_text: 'x' } },
			seat,
			{
				demand,
				...made('make'),
			},
			{ target_asset_id: 5 },
		);

	it('counts the picks against "the dice result" for every seat', () => {
		for (const t of [rumors(SEAT.preparer, false), rumors(SEAT.standIn, true)]) {
			expect(t).toContain('equal to the dice result');
		}
	});

	it('says one source sentence to every seat, with whose assets named', () => {
		const hidden = 'Hide the source of the rumor. Add it as a secret to one of';
		expect(rumors(SEAT.preparer, false)).toContain(`${hidden} your assets.`);
		for (const seat of [SEAT.standIn, SEAT.keeper] as const) {
			expect(rumors(seat, true)).toContain(`${hidden} ${NAME[SEAT.preparer]}'s assets.`);
		}
		expect(rumors(SEAT.standIn, true)).toContain('Reveal the source of the rumor. Relish in its glory.');
	});
});

describe('Spread Rumors, who the take goes to', () => {
	// A take on a make is the preparer's gain, so a keep_assets winner receives it; the
	// stand-in who asked only asks. The victim reads the line, so they are the seat asked.
	const consent = (
		seat: Seat,
		demand: boolean | Parameters<typeof withDemand>[1],
		outcome: 'make' | 'mar',
		requestedBy: Seat,
		victim: Seat,
		copyOf?: Seat,
	) =>
		panel(
			SpreadRumorsPanel,
			'spread_rumors',
			{
				spread_rumors: {
					pre_roll_done: true,
					rumor_text: 'x',
					pending_take_consent: {
						choices: ['take_asset'],
						result: outcome,
						asset_ids: [5],
						victim_id: victim,
						requested_by: requestedBy,
					},
				},
			},
			seat,
			{ demand, ...made(outcome), ...(copyOf != null ? { copyOf } : {}) },
			{ target_asset_id: 5 },
		);

	it('names the keep_assets winner as who gets it, and the stand-in as who asks', () => {
		const t = consent(SEAT.other, true, 'make', SEAT.standIn, SEAT.other);
		expect(t).toContain(`${NAME[SEAT.standIn]} asks to take this asset from you, for ${NAME[SEAT.keeper]}`);
		expect(t).toContain(`If you disagree, ${NAME[SEAT.standIn]} picks again.`);
	});

	it('reads "you" where the viewer is the one who receives', () => {
		// The keeper owns the asset being asked for, and is the recipient too.
		const t = consent(SEAT.keeper, true, 'make', SEAT.standIn, SEAT.keeper);
		expect(t).toContain(`${NAME[SEAT.standIn]} asks to take this asset from you, for you:`);
		expect(t).not.toContain(`for ${NAME[SEAT.keeper]}`);
	});

	it("names that recipient in a watcher's copy of their screen", () => {
		// Whose asset it is and who receives are both facts, so a copy names both.
		const t = consent(SEAT.other, true, 'make', SEAT.standIn, SEAT.keeper, SEAT.keeper);
		// The keeper owns the asset asked for too, so a copy of their screen names them twice.
		expect(t).toContain(
			`${NAME[SEAT.standIn]} asks to take this asset from ${NAME[SEAT.keeper]}, for ${NAME[SEAT.keeper]}:`,
		);
		expect(t).not.toMatch(/from you|for you/);
	});

	it('says "wants to take" when the asker is the one who receives', () => {
		// No demand: the preparer asks and keeps it.
		expect(consent(SEAT.other, false, 'make', SEAT.preparer, SEAT.other)).toContain(
			`${NAME[SEAT.preparer]} wants to take this asset from you:`,
		);
		// One player holding both redirects is the asker and the recipient.
		expect(consent(SEAT.other, { keepAssets: SEAT.standIn }, 'make', SEAT.standIn, SEAT.other)).toContain(
			`${NAME[SEAT.standIn]} wants to take this asset from you:`,
		);
	});

	it("keeps a mar's take with the asker, whoever keeps assets on the plan", () => {
		const t = consent(SEAT.preparer, true, 'mar', SEAT.other, SEAT.preparer);
		expect(t).toContain(`${NAME[SEAT.other]} wants to take this asset from you:`);
		expect(t).not.toContain('from you, for');
	});
});

describe('Spread Rumors, the hide-source step', () => {
	// Hiding the source shelters the secret under the PREPARER's asset when a stand-in
	// does it, so the picker names the preparer to everyone but the preparer.
	const hide = (seat: Seat, demand: boolean, extra: Record<string, unknown> = {}) =>
		panel(
			SpreadRumorsPanel,
			'spread_rumors',
			{
				spread_rumors: { pre_roll_done: true, rumor_text: 'x' },
				make_mar_choices: [{ option: 'hide_source' }],
			},
			seat,
			{ demand, ...made('make'), ...extra },
			{ target_asset_id: 5 },
		);

	it.each(SEATS)('never prints markup as text (seat %i)', (seat) => {
		for (const demand of [false, true]) {
			expect(hide(seat, demand)).not.toMatch(/\$<|<PlayerName|\{players/);
		}
	});

	it('names the preparer on the picker the stand-in and the table see', () => {
		for (const seat of [SEAT.standIn, SEAT.keeper, SEAT.other] as const) {
			expect(hide(seat, true)).toContain(`Hide on one of ${NAME[SEAT.preparer]}'s assets`);
		}
		expect(hide(SEAT.preparer, false)).toContain('Hide on one of your assets');
	});

	it('says "your" to the preparer of their own assets while a stand-in acts, and offers them no button', () => {
		const t = hide(SEAT.preparer, true);
		expect(t).toContain('Hide on one of your assets');
		expect(t).not.toContain('Hide source');
	});

	it('tells a stand-in whose assets ran out by name', () => {
		const t = hide(SEAT.standIn, true, { assets: [peer(5, 'Lord Vane', SEAT.other)] });
		expect(t).toContain(`None of ${NAME[SEAT.preparer]}'s assets can hide the source`);
	});
});

describe('Chronicle Histories, who wraps the scene', () => {
	const chronicle = (seat: Seat, demand: boolean) =>
		panel(
			ChronicleHistoriesPanel,
			'chronicle_histories',
			{
				chronicle_histories: { invoke_phase_closed: true, make_budget: 1, make_choices_done: 1 },
			},
			seat,
			{ demand, ...made('make') },
		);

	it('names the stand-in as the one who wraps it, to everyone else', () => {
		for (const seat of [SEAT.preparer, SEAT.keeper, SEAT.other] as const) {
			const t = chronicle(seat, true);
			expect(t).toContain(`The scene stays open until ${NAME[SEAT.standIn]} wraps it.`);
			expect(t).not.toContain('Wrap the scene');
		}
	});

	it('gives the stand-in the button, not a line about themself', () => {
		const t = chronicle(SEAT.standIn, true);
		expect(t).toContain('Wrap the scene');
		expect(t).not.toContain('wraps it.');
	});

	it('names the preparer when nobody stands in', () => {
		expect(chronicle(SEAT.other, false)).toContain(`The scene stays open until ${NAME[SEAT.preparer]} wraps it.`);
	});
});

describe('Make Introductions, who settles the newcomers', () => {
	const intros = (seat: Seat, demand: boolean, copyOf?: Seat) =>
		panel(
			MakeIntroductionsPanel,
			'make_introductions',
			{
				make_introductions: { peer_count: 1, mar_pending: true, drafts: [{ id: 'd1', name: 'Lady Vane' }] },
				make_mar_choices: [],
				choice_auto_applied: true,
			},
			seat,
			{ demand, ...made('mar'), ...(copyOf != null ? { copyOf } : {}) },
		);

	it('gives the stand-in the fates form and everyone else a copy of it (the panel is drawn as the stand-in)', () => {
		expect(intros(SEAT.standIn, true)).toContain('Resolve Lady Vane');
		for (const seat of [SEAT.preparer, SEAT.keeper, SEAT.other] as const) {
			expect(intros(seat, true, SEAT.standIn)).toBe(intros(SEAT.standIn, true));
		}
	});

	it('gives the preparer the form when nobody stands in', () => {
		expect(intros(SEAT.preparer, false)).toContain('Resolve Lady Vane');
	});
});

describe('Liaise, Things We Share as a whole, from each seat', () => {
	// The panel itself, with the option already picked, so what it passes to the hint is pinned
	// too: a hint written back into ThingsWeShare's own option list would show here.
	const lp = {
		id: PLAN_ID,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'things_we_share' } }),
	};
	const share = (seat: Seat, key: string, demand: Parameters<typeof withDemand>[1] | boolean = true) => {
		const ctx = ctxFor(lp, seat, { demand });
		const seats = liaiseSeats(ctx, lp as never, clStateOf(lp as never));
		return textOf(
			render(ThingsWeShare, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: { ctx, plan: lp as never, seats, initialChoice: key },
			}).body,
		);
	};

	it('tells the stand-in what each pick does for the preparer and the keeper, never "you"', () => {
		expect(share(SEAT.standIn, 'take_gift')).toContain(
			`Pick one of their non-peer assets — it transfers to ${NAME[SEAT.keeper]}.`,
		);
		expect(share(SEAT.standIn, 'look_at_secret')).toContain(
			`Pick one of their assets — ${NAME[SEAT.preparer]} will learn its secrets.`,
		);
		expect(share(SEAT.standIn, 'leverage_partner')).toContain(
			`Pick one of their assets; ${NAME[SEAT.preparer]} banks a die for a future roll.`,
		);
		for (const key of ['take_gift', 'look_at_secret', 'leverage_partner']) {
			expect(share(SEAT.standIn, key)).not.toMatch(/it transfers to you|you'll learn|you bank/);
		}
	});

	it('says "you" to the partner and to a stand-in who also keeps the assets', () => {
		expect(share(SEAT.other, 'take_gift')).toContain('it transfers to you.');
		expect(share(SEAT.other, 'look_at_secret')).toContain("you'll learn its secrets.");
		expect(share(SEAT.standIn, 'take_gift', { keepAssets: SEAT.standIn })).toContain('it transfers to you.');
	});

	it('says "you" to the preparer when nobody stands in', () => {
		expect(share(SEAT.preparer, 'take_gift', false)).toContain('it transfers to you.');
	});
});

describe("Liaise, Things We Share: update and break take any of the partner's peers", () => {
	// Owner, 2026-12-06 (p.69): whoever updates or breaks the partner's peer chooses which, the main
	// character included. The partner here is kit (SEAT.other); sol (SEAT.standIn) fills ravi's seat.
	const note = (id: number, asset_id: number, is_torn = false) => ({
		id,
		asset_id,
		position: id,
		text: `note ${id}`,
		is_torn,
	});
	const withNotes = (a: ReturnType<typeof peer>, notes: ReturnType<typeof note>[], main = false) => ({
		...a,
		is_main_character: main,
		marginalia: notes,
	});
	const KIT = SEAT.other;
	const assets = [
		withNotes(peer(5, 'Lord Vane', KIT), [note(1, 5), note(2, 5)]),
		withNotes(peer(7, 'Lady Orr', KIT), [note(3, 7)], true), // the main character, one note left
		withNotes(peer(8, 'Old Wreck', KIT), [note(4, 8, true)]), // every note torn
		peer(9, 'Blank Page', KIT), // no notes at all
		withNotes(peer(6, 'Dame Orr', SEAT.preparer), [note(5, 6)]), // the preparer's own
	];
	const lp = {
		id: PLAN_ID,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		// The meeting peers are not what limits the pick, so name one that is not in the list.
		resolution_data: JSON.stringify({
			liaise: { partner_id: KIT, phase: 'things_we_share', preparer_peer_id: 6, partner_peer_id: 5 },
		}),
	};
	const draw = (
		seat: Seat,
		key: string,
		picked: { asset?: number; marg?: number } = {},
		extra: Record<string, unknown> = {},
		submitted: number[] = [],
	) => {
		const plan = {
			...lp,
			resolution_data: JSON.stringify({
				liaise: { ...JSON.parse(lp.resolution_data).liaise, share_submitter_ids: submitted },
			}),
		};
		const ctx = ctxFor(plan, seat, { assets, ...extra });
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return textOf(
			render(ThingsWeShare, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: {
					ctx,
					plan: plan as never,
					seats,
					initialChoice: key,
					initialAssetID: picked.asset ?? null,
					initialMargID: picked.marg ?? null,
				},
			}).body,
		);
	};

	it("lists the partner's live peers that have an untorn note, for the stand-in as for the partner's other side", () => {
		for (const key of ['update_peer', 'break_peer']) {
			// With no demand the preparer fills their own seat; with one, the stand-in does.
			for (const [seat, demand] of [
				[SEAT.standIn, true],
				[SEAT.preparer, false],
			] as const) {
				const t = draw(seat, key, {}, { demand });
				expect(t).toContain('Lord Vane');
				expect(t).toContain('Lady Orr');
				expect(t, 'every note torn').not.toContain('Old Wreck');
				expect(t, 'no notes at all').not.toContain('Blank Page');
				expect(t, "the chooser's own peer is not the partner's").not.toContain('Dame Orr');
			}
		}
	});

	it('says why peers are missing, in one line, and only when some are', () => {
		expect(draw(SEAT.standIn, 'break_peer')).toContain("Peers with no untorn note can't be updated or broken.");
		const allGood = assets.filter((a) => a.id !== 8 && a.id !== 9);
		expect(draw(SEAT.standIn, 'break_peer', {}, { assets: allGood })).not.toContain('no untorn note');
	});

	it('says "unavailable" only when no peer is left to choose', () => {
		const none = [withNotes(peer(8, 'Old Wreck', KIT), [note(4, 8, true)])];
		expect(draw(SEAT.standIn, 'break_peer', {}, { assets: none })).toContain('Break is unavailable');
		expect(draw(SEAT.standIn, 'update_peer', {}, { assets: none })).toContain('Update is unavailable');
		expect(draw(SEAT.standIn, 'break_peer')).not.toContain('unavailable');
	});

	it('names no "meeting peer" and no "your partner", whoever reads it', () => {
		for (const seat of SEATS) {
			for (const key of ['update_peer', 'break_peer']) {
				const t = draw(seat, key, { asset: 5 }, { demand: seat === SEAT.preparer ? false : true });
				expect(t).not.toMatch(/meeting peer|your partner/i);
			}
		}
	});

	it("is one picker of notes over the partner's peers: no separate peer picker, and the label says what it takes", () => {
		const t = draw(SEAT.standIn, 'break_peer');
		expect(t).toContain('Marginalia to tear');
		expect(t).not.toContain('Peer to break');
		expect(draw(SEAT.standIn, 'update_peer')).toContain('Marginalia to rewrite');
		expect(t, 'each peer is drawn once').toMatch(/Lord Vane/);
		expect(t.match(/Lord Vane/g)).toHaveLength(1);
	});

	it('says the main character goes, only when the break destroys it: its last note, a break, not an update', () => {
		const mcNote = /main character/;
		expect(draw(SEAT.standIn, 'break_peer', { asset: 7, marg: 3 })).toMatch(mcNote);
		expect(draw(SEAT.standIn, 'break_peer', { asset: 7 }), 'no note chosen yet').not.toMatch(mcNote);
		expect(draw(SEAT.standIn, 'update_peer', { asset: 7, marg: 3 }), 'an update destroys nothing').not.toMatch(mcNote);
		const twoNotes = assets.map((a) =>
			a.id === 7 ? withNotes(peer(7, 'Lady Orr', KIT), [note(3, 7), note(6, 7)], true) : a,
		);
		expect(draw(SEAT.standIn, 'break_peer', { asset: 7, marg: 3 }, { assets: twoNotes }), 'it survives').not.toMatch(
			mcNote,
		);
		expect(draw(SEAT.standIn, 'break_peer', { asset: 5, marg: 1 }), 'an ordinary peer').not.toMatch(mcNote);
	});

	it("names the main character's owner to the stand-in and 'your' to the owner who holds both seats", () => {
		expect(draw(SEAT.standIn, 'break_peer', { asset: 7, marg: 3 })).toContain("kit's main character");
		// The partner as demander holds both seats. Their own seat (aimed at the preparer's peers) is
		// done, so the form is the preparer's seat, aimed at their own peers: the main character is "your".
		const asKit = draw(KIT, 'break_peer', { asset: 7, marg: 3 }, { demand: { performSteps: KIT } }, [KIT]);
		expect(asKit).toContain('is your main character');
	});
});

describe('Propose Duel, the take after the final roll', () => {
	// The target (kit) staked three assets; the preparer's side made 2 of them. The stand-in (sol)
	// picks which two, and the keeper (mel) is who receives them.
	const duelPlan = {
		id: PLAN_ID,
		game_id: 1,
		plan_type: 'propose_duel',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		target_player_id: SEAT.other,
	};
	const kitsPeers = [30, 31, 32].map((id) => peer(id, `Kit Peer ${id - 29}`, SEAT.other));
	const ravisPeer = peer(33, 'Ravi Peer', SEAT.preparer);
	const stakes = [...kitsPeers, ravisPeer].map((a, i) => ({
		id: 100 + i,
		plan_id: PLAN_ID,
		player_id: a.owner_id,
		asset_id: a.id,
		is_resolved: false,
		hidden_die: null,
	}));
	const take = (outcome: 'make' | 'mar', seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
		textOf(
			render(RollPhase, {
				props: {
					plan: duelPlan as never,
					plans: [duelPlan, ...(demand ? withDemand(PLAN_ID, demand === true ? {} : demand) : [])] as never,
					duelRes: { phase: 'roll' } as never,
					players: PLAYERS as never,
					assets: [...kitsPeers, ravisPeer] as never,
					currentPlayerID: seat,
					stakes: stakes as never,
					activeRoll: { id: 4, result: 2, difficulty: 1, adjusted_difficulty: 1 } as never,
					rollOutcome: outcome,
					onPlansChanged: () => {},
				},
			}).body,
		);

	it.each(SEATS)(
		'a make: the stand-in holds the pick, the keeper receives it, nobody else is asked (seat %i)',
		(seat) => {
			const t = take('make', seat, true);
			expect(t).toContain(`${NAME[SEAT.keeper]} takes 2 staked assets from ${NAME[SEAT.other]}.`);
			expect(t).not.toContain(`${NAME[SEAT.preparer]} takes`);
			if (seat === SEAT.standIn) {
				expect(t).toContain('Kit Peer 1');
				expect(t).toContain('Pick 2 more');
			} else {
				// Not the preparer either: the server refuses them the claim.
				expect(t).not.toMatch(/Pick \d more|Take \d staked|Kit Peer/);
			}
		},
	);

	it("a make with no demand is the preparer's pick, as ever", () => {
		expect(take('make', SEAT.preparer, false)).toContain('Pick 2 more');
		expect(take('make', SEAT.standIn, false)).not.toContain('Pick 2 more');
		expect(take('make', SEAT.other, false)).toContain(
			`${NAME[SEAT.preparer]} takes 2 staked assets from ${NAME[SEAT.other]}.`,
		);
	});

	it('a stand-in who keeps the assets too both picks and receives', () => {
		const t = take('make', SEAT.standIn, { keepAssets: SEAT.standIn });
		expect(t).toContain(`${NAME[SEAT.standIn]} takes 2 staked assets from ${NAME[SEAT.other]}.`);
		expect(t).toContain('Pick 2 more');
	});

	it.each(SEATS)("a mar is the target's alone, demand or not (seat %i)", (seat) => {
		const t = take('mar', seat, true);
		expect(t).toContain(`${NAME[SEAT.other]} may take 1 staked asset from ${NAME[SEAT.preparer]}, or spare them.`);
		if (seat === SEAT.other) expect(t).toContain(`Spare ${NAME[SEAT.preparer]}`);
		else expect(t).not.toMatch(/Spare ravi|Pick \d more/);
	});
});

// Copy that said "you" or "your" for the preparer to a stand-in who reads it for them, or to
// the table. The audit of 2026-12-08 found each one; every case renders every seat, with the
// demand and without it.
describe('Spread Propaganda, the mar picker names whose retinue, head and assets', () => {
	// Every seat's real screen: the one who picks sees their own, and every other seat sees a copy of
	// it (round 16), drawn as the picker. The picker is the preparer, or the stand-in under a demand.
	const mar = (seat: Seat, demand: boolean) => {
		const picker = demand ? SEAT.standIn : SEAT.preparer;
		return panelHTML(SpreadPropagandaPanel, 'spread_propaganda', { spread_propaganda: { pre_roll_done: true } }, seat, {
			demand,
			copyOf: seat === picker ? undefined : picker,
			...made('mar'),
		});
	};
	const lines = (whose: string) => [
		`A peer leaves ${whose} retinue (give to another player)`,
		`Keep ${whose} head down — next plan cannot involve esteem`,
		`Word of ${whose} laughable ideas gets around — break one of ${whose} assets`,
	];

	it.each(SEATS)("names the preparer on a stand-in's screen and every copy of it (seat %i)", (seat) => {
		const html = mar(seat, true);
		for (const line of lines(`${NAME[SEAT.preparer]}'s`)) expect(textOf(html)).toContain(line);
		expect(textOf(html)).not.toMatch(/\byour\b/);
		// The stepper's buttons say the same to a screen reader.
		for (const line of lines(`${NAME[SEAT.preparer]}'s`)) expect(html).toContain(`aria-label="More ${line}`);
	});

	it.each(SEATS)('says "your" on the preparer\'s own mar and names them on every copy of it (seat %i)', (seat) => {
		const html = mar(seat, false);
		const whose = seat === SEAT.preparer ? 'your' : `${NAME[SEAT.preparer]}'s`;
		for (const line of lines(whose)) {
			expect(textOf(html)).toContain(line);
			// The stepper's buttons say the same to a screen reader.
			expect(html).toContain(`aria-label="More ${line}`);
		}
		if (seat !== SEAT.preparer) expect(textOf(html)).not.toMatch(/\byour\b/);
	});
});

describe('Spread Propaganda, the artifact a make creates', () => {
	const make = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
		panel(
			SpreadPropagandaPanel,
			'spread_propaganda',
			{
				spread_propaganda: { pre_roll_done: true, artifact_required: true },
				make_mar_choices: [{ option: 'create_artifact' }],
			},
			seat,
			{ demand, ...made('make') },
		);

	it('tells the stand-in whose message it is and who gets the artifact, never "your"', () => {
		const t = make(SEAT.standIn, true);
		expect(t).toContain(`${NAME[SEAT.preparer]}'s message sets society ablaze`);
		expect(t).not.toContain('Your message');
		expect(t).toContain(`The artifact goes to ${NAME[SEAT.keeper]}.`);
	});

	it('says "you" about the artifact only to a stand-in who also keeps the assets', () => {
		const t = make(SEAT.standIn, { keepAssets: SEAT.standIn });
		expect(t).toContain('The artifact goes to you.');
		expect(t).toContain(`${NAME[SEAT.preparer]}'s message sets society ablaze`);
	});

	it("keeps the preparer's own screen in the second person, the artifact theirs", () => {
		const t = make(SEAT.preparer, false);
		expect(t).toContain('Your message sets society ablaze');
		expect(t).toContain('The artifact goes to you.');
	});

	describe('the naming box', () => {
		const html = (seat: Seat, demand: Parameters<typeof withDemand>[1] | boolean) =>
			panelHTML(
				SpreadPropagandaPanel,
				'spread_propaganda',
				{
					spread_propaganda: { pre_roll_done: true, artifact_required: true },
					make_mar_choices: [{ option: 'create_artifact' }],
				},
				seat,
				{ demand, ...made('make') },
			);

		it('says "your new artifact asset" to the preparer, who gets the artifact', () => {
			expect(namePlaceholder(html(SEAT.preparer, false))).toBe('Name your new artifact asset…');
		});

		it('says "the new artifact asset" to a stand-in naming one that goes to someone else', () => {
			expect(namePlaceholder(html(SEAT.standIn, true))).toBe('Name the new artifact asset…');
		});

		it('says "your" to a stand-in who also keeps the assets', () => {
			expect(namePlaceholder(html(SEAT.standIn, { keepAssets: SEAT.standIn }))).toBe('Name your new artifact asset…');
		});
	});

	it.each([SEAT.preparer, SEAT.keeper, SEAT.other] as const)(
		'draws the author form for nobody but the stand-in (seat %i)',
		(seat) => {
			expect(make(seat, true)).not.toContain('sets society ablaze');
		},
	);
});

// A buffet is static text in a closed disclosure the server render leaves out, and it is the same
// words from every seat, so it is drawn open from the tabs themselves: the text a stand-in, the
// keep-assets winner, the target and the other players all read.
const tabText = (tabs: BuffetTab[]) =>
	tabs.map((t) => textOf(render(BuffetTabs, { props: { tabs, defaultTab: t.key } }).body)).join(' | ');

describe('Exchange Courtiers, the "What can happen?" reference every seat reads', () => {
	const t = tabText(EC_BUFFET_TABS);

	it("reads in the third person about the preparer's dice and assets", () => {
		expect(t).toContain('based on how much the preparer beat the difficulty by');
		expect(t).toContain("The target will break one of the preparer's assets.");
		expect(t).toContain('based on how much the preparer missed the difficulty by');
		expect(t).not.toMatch(/You take|how much you|one of your assets/);
	});

	it('does not say the preparer takes the peer, since the keep-assets winner may', () => {
		expect(t).toContain("The targeted peer goes to the preparer, or to whoever keeps the plan's assets.");
		expect(t).not.toContain('The preparer takes the targeted peer');
	});

	it("agrees with the make list's own neutral line", () => {
		const messy = MAKE_OPTIONS.exchange_courtiers?.find((o) => o.key === 'messy');
		expect(t).toContain(messy?.desc?.replace("{preparer's}", "the preparer's"));
	});
});

describe('Chronicle Histories, the Make tab every seat reads', () => {
	it('counts options against the dice result, not "your result"', () => {
		const t = tabText(HISTORIES_BUFFET_TABS);
		expect(t).toContain('Choose X options equal to the dice result:');
		expect(t).not.toContain('your result');
	});
});

describe("Liaise, a stand-in fills the preparer's seat", () => {
	const lp = (phase: string, extra: Record<string, unknown> = {}) => ({
		id: PLAN_ID,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase, ...extra } }),
	});
	type Demand = Parameters<typeof withDemand>[1] | boolean;
	// Whose screen each seat reads: the viewer's own when they hold a seat (they are in `actors`),
	// otherwise a copy of the first one who must act.
	const draw = (
		component: Component<any>,
		plan: ReturnType<typeof lp>,
		seat: Seat,
		demand: Demand,
		copyOf: Seat | undefined,
		extra: Record<string, unknown> = {},
	) => {
		const ctx = ctxFor(plan, seat, { demand, copyOf });
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return textOf(
			render(component, {
				context: screenOf(ctx.currentPlayerID, ctx.copy),
				props: { ctx, plan: plan as never, seats, ...extra },
			}).body,
		);
	};
	const keep = (seat: Seat, demand: Demand, copyOf?: Seat, kept: number[] = []) =>
		draw(
			SecretsWeKeep,
			lp('secrets_we_keep', { kept_secrets: kept.map((player_id) => ({ player_id })) }),
			seat,
			demand,
			copyOf,
		);
	const share = (seat: Seat, demand: Demand, copyOf?: Seat, submitted: number[] = []) =>
		draw(
			ThingsWeShare,
			lp('things_we_share', {
				// Things We Share opens once both seats have kept a secret.
				kept_secrets: [SEAT.preparer, SEAT.other].map((player_id) => ({ player_id })),
				share_submitter_ids: submitted,
			}),
			seat,
			demand,
			copyOf,
			{
				initialChoice: 'look_at_secret',
			},
		);

	// One sentence per step (design principle 10), read by whoever fills a seat: the preparer, the
	// stand-in for them, or the partner. The names follow the seat; "you" is only the screen's own
	// player, and in a watcher's copy it is nobody.
	const nameOfSeat = (holder: Seat) => NAME[holder === SEAT.other ? SEAT.other : SEAT.preparer];
	const keepLines = (holder: Seat, copy: boolean) => [
		`Pick one of ${holder === SEAT.standIn || copy ? `${nameOfSeat(holder)}'s` : 'your'} assets to hold the secret`,
		'When both sides have kept a secret, Things We Share begins.',
	];
	const shareLines = (holder: Seat, copy: boolean) => {
		const from = NAME[holder === SEAT.other ? SEAT.preparer : SEAT.other];
		const who = holder === SEAT.standIn || copy ? nameOfSeat(holder) : 'you';
		return [
			`Pick one option for ${from}'s assets.`,
			`None of ${from}'s assets has a secret ${who} can't already read.`,
			'When both sides have chosen, the parting begins.',
		];
	};
	// For each step: whose screen each seat reads. A seat that holds neither Liaise seat draws a copy
	// of the first one who acts.
	const grid = (
		lines: (holder: Seat, copy: boolean) => string[],
		draw: (seat: Seat, demand: Demand, copyOf?: Seat) => string,
	) => {
		it.each(SEATS)('with a demand, the stand-in and the partner each read their seat (seat %i)', (seat) => {
			const holder = seat === SEAT.other ? SEAT.other : SEAT.standIn;
			const t = draw(seat, true, seat === holder ? undefined : holder);
			for (const line of lines(holder, seat !== holder)) expect(t, NAME[seat]).toContain(line);
		});
		it.each(SEATS)('with no demand, each seat reads its own; a copy is the first to act (seat %i)', (seat) => {
			const holder = seat === SEAT.other ? SEAT.other : SEAT.preparer;
			const t = draw(seat, false, seat === holder ? undefined : holder);
			for (const line of lines(holder, seat !== holder)) expect(t, NAME[seat]).toContain(line);
		});
	};

	describe('Secrets We Keep', () => {
		grid(keepLines, (seat, demand, copyOf) => keep(seat, demand, copyOf));

		it('has the stand-in who is also the partner read the two sides once their own seat has kept its secret', () => {
			const both = { performSteps: SEAT.other } as const;
			const t = keep(SEAT.other, both, undefined, [SEAT.other]);
			for (const line of keepLines(SEAT.standIn, false)) expect(t).toContain(line);
		});
	});

	describe('Things We Share', () => {
		// Once a seat has picked there is no one left to pick from, so no name and no "?".
		it.each([
			['the preparer', SEAT.preparer, false, SEAT.preparer],
			['the partner', SEAT.other, false, SEAT.other],
		] as const)('drops whose assets once %s has picked', (_, seat, demand, submitted) => {
			const t = share(seat, demand, undefined, [submitted]);
			expect(t).toContain("Picks are revealed once both players have submitted. You've submitted your pick.");
			expect(t).not.toContain('Pick one option');
			expect(t).not.toContain('?');
		});

		it('names the other seat for a stand-in holding both, with one picked and one open', () => {
			const t = share(SEAT.other, { performSteps: SEAT.other }, undefined, [SEAT.preparer]);
			expect(t).toContain(`Pick one option for ${NAME[SEAT.preparer]}'s assets.`);
			expect(t).not.toContain("You've submitted your pick.");
		});

		grid(shareLines, (seat, demand, copyOf) => share(seat, demand, copyOf));

		it('has the stand-in who is also the partner read the two sides once their own seat has chosen', () => {
			const both = { performSteps: SEAT.other } as const;
			// They now pick for the preparer from the partner's assets, which are their own.
			const t = share(SEAT.other, both, undefined, [SEAT.other]);
			expect(t).toContain('Pick one option for your assets.');
			expect(t).toContain(`None of your assets has a secret ${NAME[SEAT.preparer]} can't already read.`);
		});
	});
});

describe('Liaise, Things We Share: the stand-in\'s "Look at partner\'s secrets" list', () => {
	// The look grants the secrets to the PREPARER's seat (applyLookAtSecret), so what the stand-in
	// reads says nothing about the pick. Owner, 2026-12-08: list every asset that holds a secret
	// (existence), mark the ones the preparer already reads in full, and keep them pickable. The
	// preparer's own picker, and the partner's for their own seat, keep the filter by what THEY read.
	const KIT = SEAT.other;
	const withSecrets = (id: number, name: string, owner: number, secret_count: number) => ({
		...peer(id, name, owner),
		secret_count,
	});
	const VANE = 5; // kit's; the preparer reads its one secret in full, the stand-in reads none of it
	const ORR = 7; // kit's; two secrets, the stand-in reads both, the preparer reads neither
	const assets = [
		withSecrets(VANE, 'Lord Vane', KIT, 1),
		withSecrets(ORR, 'Lady Orr', KIT, 2),
		withSecrets(8, 'Blank Page', KIT, 0),
		withSecrets(6, 'Dame Orr', SEAT.preparer, 1),
	];
	const plan = {
		id: PLAN_ID,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ liaise: { partner_id: KIT, phase: 'things_we_share' } }),
	};
	const MARK = `${NAME[SEAT.preparer]} already reads every secret here`;
	/** The picker for `seat`, who reads `known` secrets per asset; `readsAll` is what the server said. */
	const picker = (
		seat: Seat,
		known: Record<number, number>,
		opts: { demand?: boolean; readsAll?: number[] | null; assets?: typeof assets } = {},
	) => {
		const ctx = ctxFor(plan, seat, { demand: opts.demand ?? true, assets: opts.assets ?? assets });
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return textOf(
			render(ThingsWeShare, {
				props: {
					ctx,
					plan: plan as never,
					seats,
					initialChoice: 'look_at_secret',
					initialReadsAll: opts.readsAll ?? null,
				},
				context: new Map<symbol, unknown>([
					[SECRET_COUNTS_KEY, { known: (id: number) => known[id] ?? 0 }],
					...screenOf(ctx.currentPlayerID, ctx.copy),
				]),
			}).body,
		);
	};
	const count = (text: string, needle: string) => text.split(needle).length - 1;
	// What the stand-in reads for itself: all of Lady Orr, none of Lord Vane.
	const standInReads = { [ORR]: 2 };

	it("lists every asset with a secret for the stand-in, whatever the stand-in reads, and marks the preparer's", () => {
		const t = picker(SEAT.standIn, standInReads, { readsAll: [VANE] });
		expect(t).toContain('Lord Vane');
		expect(t).toContain('Lady Orr'); // the stand-in reads it in full; the preparer does not: still listed
		expect(t).not.toContain('Blank Page'); // nothing to read, nothing to look at
		expect(t).not.toContain('Dame Orr'); // not the partner's
		expect(count(t, MARK)).toBe(1);
		expect(t.indexOf(MARK)).toBeGreaterThan(t.indexOf('Lord Vane'));
		expect(t.indexOf(MARK)).toBeLessThan(t.indexOf('Lady Orr'));
	});

	it('lists them unmarked until the server has answered, and never hides one', () => {
		const t = picker(SEAT.standIn, standInReads, { readsAll: null });
		expect(t).toContain('Lord Vane');
		expect(t).toContain('Lady Orr');
		expect(t).not.toContain('already reads every secret');
	});

	it('marks every asset the preparer reads in full, and none the preparer does not', () => {
		const t = picker(SEAT.standIn, {}, { readsAll: [VANE, ORR] });
		expect(count(t, MARK)).toBe(2);
		expect(picker(SEAT.standIn, {}, { readsAll: [] })).not.toContain('already reads every secret');
	});

	it("names the empty state by existence: the partner's assets hold no secret", () => {
		const bare = assets.map((a) => ({ ...a, secret_count: 0 }));
		const t = picker(SEAT.standIn, standInReads, { assets: bare });
		expect(t).toContain(`None of ${NAME[KIT]}'s assets has a secret ${NAME[SEAT.preparer]} can't already read.`);
	});

	it("keeps the preparer's own picker filtered by what the preparer reads, and unmarked", () => {
		// The preparer reads Lord Vane in full and none of Lady Orr; nobody stands in.
		const t = picker(SEAT.preparer, { [VANE]: 1 }, { demand: false, readsAll: [VANE] });
		expect(t).toContain('Lady Orr');
		expect(t).not.toContain('Lord Vane');
		expect(t).not.toContain('already reads every secret');
		const none = picker(SEAT.preparer, { [VANE]: 1, [ORR]: 2 }, { demand: false });
		expect(none).toContain(`None of ${NAME[KIT]}'s assets has a secret you can't already read.`);
	});

	it("keeps the partner's picker for their own seat filtered by what the partner reads", () => {
		// The partner picks from the preparer's assets: Dame Orr, one secret.
		expect(picker(SEAT.other, {}, { demand: false })).toContain('Dame Orr');
		const read = picker(SEAT.other, { 6: 1 }, { demand: false });
		expect(read).not.toContain('Dame Orr');
		expect(read).toContain(`None of ${NAME[SEAT.preparer]}'s assets has a secret you can't already read.`);
		expect(read).not.toContain('already reads every secret');
	});
});

describe("Seek Answers, reveal: the stand-in's list marks what the preparer already reads", () => {
	// The reveal's secrets go to the PREPARER's seat, so what the stand-in reads says nothing about
	// the pick. Owner, 2026-12-19 (principle 9, "Who a step may be aimed at"): the stand-in gets every
	// asset with a secret, marked where the preparer already reads it in full, and may still pick it.
	// The preparer's own list leaves out what they read in full, as before; a copy stays unmarked.
	const KIT = SEAT.other;
	const withSecrets = (id: number, name: string, owner: number, secret_count: number) => ({
		...peer(id, name, owner),
		secret_count,
	});
	const VANE = 5; // kit's; the preparer reads its one secret in full
	const ORR = 7; // kit's; two secrets, the preparer reads neither
	const assets = [
		withSecrets(VANE, 'Lord Vane', KIT, 1),
		withSecrets(ORR, 'Lady Orr', KIT, 2),
		withSecrets(6, 'Dame Orr', SEAT.preparer, 1), // the preparer's own: never offered
	];
	const plan = {
		id: PLAN_ID,
		plan_type: 'seek_answers',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		resolution_data: JSON.stringify({
			make_mar_choices: [{ option: 'reveal_secret' }],
			seek_answers: { pre_roll_done: true },
		}),
	};
	const MARK = `${NAME[SEAT.preparer]} already reads every secret here`;
	const list = (
		seat: Seat,
		known: Record<number, number>,
		opts: { demand?: boolean; readsAll?: number[] | null; copyOf?: number } = {},
	) => {
		const ctx = ctxFor(plan, seat, { demand: opts.demand ?? true, assets, copyOf: opts.copyOf });
		const scene = seekScene(ctx, plan as never, (id) => known[id] ?? 0);
		return textOf(
			render(RevealSecret, {
				props: { ctx, plan: plan as never, scene, drafts: new SeekDrafts(), initialReadsAll: opts.readsAll ?? null },
			}).body,
		);
	};
	const count = (text: string, needle: string) => text.split(needle).length - 1;

	it('lists every asset with a secret for the stand-in and marks the one the preparer reads in full', () => {
		const t = list(SEAT.standIn, {}, { readsAll: [VANE] });
		expect(t).toContain('Lord Vane'); // marked, and still pickable
		expect(t).toContain('Lady Orr');
		expect(t).not.toContain('Dame Orr'); // the preparer's own asset
		expect(count(t, MARK)).toBe(1);
		expect(t.indexOf(MARK)).toBeGreaterThan(t.indexOf('Lord Vane'));
		expect(t.indexOf(MARK)).toBeLessThan(t.indexOf('Lady Orr'));
	});

	it('lists them unmarked until the server has answered, and never hides one', () => {
		const t = list(SEAT.standIn, {}, { readsAll: null });
		expect(t).toContain('Lord Vane');
		expect(t).toContain('Lady Orr');
		expect(t).not.toContain('already reads every secret');
	});

	it("keeps the preparer's own list filtered by what they read, and unmarked", () => {
		const t = list(SEAT.preparer, { [VANE]: 1 }, { demand: false, readsAll: [VANE] });
		expect(t).toContain('Lady Orr');
		expect(t).not.toContain('Lord Vane');
		expect(t).not.toContain('already reads every secret');
		// Even an answer naming a listed asset draws no mark on the preparer's own list.
		expect(list(SEAT.preparer, {}, { demand: false, readsAll: [ORR] })).not.toContain('already reads every secret');
	});

	it("keeps a watcher's copy unmarked, listed by existence", () => {
		const t = list(SEAT.preparer, {}, { copyOf: SEAT.standIn, readsAll: [VANE] });
		expect(t).toContain('Lord Vane');
		expect(t).not.toContain('already reads every secret');
	});
});

// Design principle 10 on the steps a demand can split: one version of each sentence, read from the
// three seats it has to be true for. "Watching" is the preparer's copy of the stand-in's screen,
// which reads the names as the stand-in's own screen does.
describe('step sentences, from the preparer, the stand-in and the preparer watching', () => {
	const P = NAME[SEAT.preparer];
	type Where = { seat: Seat; demand: boolean; copyOf?: Seat };
	const SEATED: Record<'own' | 'standIn' | 'watching', Where> = {
		own: { seat: SEAT.preparer, demand: false },
		standIn: { seat: SEAT.standIn, demand: true },
		watching: { seat: SEAT.preparer, demand: true, copyOf: SEAT.standIn },
	};
	const kit = SEAT.other;

	const riposte = ({ seat, demand, copyOf }: Where) =>
		panel(
			ExchangeCourtiersPanel,
			'exchange_courtiers',
			{
				exchange_courtiers: { fair_trade_asset_id: 6, fair_trade_accepted: false, riposte_allowed: true },
				top: { choice_submitted: true },
				choice_submitted: true,
			},
			seat,
			{ demand, copyOf, ...made('mar') },
			{ target_player_id: kit, target_asset_id: 5 },
		);
	const addendum = ({ seat, demand, copyOf }: Where) =>
		panel(
			ProposeDecreePanel,
			'propose_decree',
			{
				propose_decree: {
					signatory_id: SEAT.preparer,
					signatory_player_ids: [SEAT.preparer, kit],
					debate_started: true,
					outcome: 'make',
				},
			},
			seat,
			{ demand, copyOf, ...made('make') },
		);
	const spMar =
		(option: 'break_self' | 'give_peer', extra: Record<string, unknown> = {}) =>
		(where: Where) =>
			panel(
				SpreadPropagandaPanel,
				'spread_propaganda',
				{ spread_propaganda: { pre_roll_done: true }, make_mar_choices: [{ option }], choice_submitted: true },
				where.seat,
				{ demand: where.demand, copyOf: where.copyOf, ...made('mar'), ...extra },
			);

	it.each([
		['the riposte', riposte, (whose: string) => `takes ${whose} Dame Orr.`],
		['the rider', addendum, () => "Add a rider to the final law's text."],
		['break an asset', spMar('break_self'), (whose: string) => `Break one of ${whose} own assets.`],
		['give up a peer', spMar('give_peer'), (whose: string) => `A peer leaves ${whose} retinue.`],
	])('says %s one way', (_, step, line) => {
		expect(step(SEATED.own)).toContain(line('your'));
		expect(step(SEATED.standIn)).toContain(line(`${P}'s`));
		expect(step(SEATED.watching)).toContain(line(`${P}'s`));
	});

	it('says who signs the rider, beside the field', () => {
		expect(addendum(SEATED.own)).toContain('Signed by you');
		expect(addendum(SEATED.standIn)).toContain(`Signed by ${P}`);
		expect(addendum(SEATED.watching)).toContain(`Signed by ${P}`);
	});

	// On a mar the rumor's author is the target player, hiding their OWN source.
	it('names a counter-rumor\'s author as the source, and says "you" to them', () => {
		const hide = (seat: Seat, copyOf?: Seat) =>
			panel(
				SpreadRumorsPanel,
				'spread_rumors',
				{
					spread_rumors: { pre_roll_done: true, rumor_text: 'x', counter_rumor_text: 'y' },
					make_mar_choices: [{ option: 'hide_source' }],
					choice_submitted: true,
				},
				seat,
				{ demand: false, copyOf, ...made('mar') },
				{ target_asset_id: 5 },
			);
		expect(hide(kit)).toContain('One of your assets will hide the Secret that you spread the rumor.');
		expect(hide(kit)).toContain('Only you can read it.');
		expect(hide(SEAT.preparer)).toContain(
			`One of ${NAME[kit]}'s assets will hide the Secret that ${NAME[kit]} spread the rumor.`,
		);
		// A watcher's copy of the author's screen names them, on screen and to a screen reader.
		const source = NAME[kit];
		const copyLine = `One of ${source}'s assets will hide the Secret that ${source} spread the rumor.`;
		expect(hide(SEAT.preparer, kit)).toContain(copyLine);
		expect(hide(SEAT.preparer, kit)).not.toMatch(/\byour\b/i);
	});

	// The pick step's steppers are labelled for a screen reader apart from the drawn words.
	it('tells a screen reader what the screen says: the name in a copy, "your" on their own', () => {
		const pick = (seat: Seat, copyOf?: Seat) =>
			panelHTML(
				SpreadRumorsPanel,
				'spread_rumors',
				{ spread_rumors: { pre_roll_done: true, rumor_text: 'x', counter_rumor_text: 'y' } },
				seat,
				{ demand: false, copyOf, ...made('mar') },
				{ target_asset_id: 5 },
			);
		const words = (whose: string) => `Add it as a secret to one of ${whose} assets.`;
		// The stepper's button reads the option's words to a screen reader.
		const heard = (html: string) => html.match(/aria-label="More Hide the source[^"]*"/)?.[0] ?? '';
		const own = pick(kit);
		expect(textOf(own)).toContain(words('your'));
		expect(heard(own)).toContain(words('your'));
		const copy = pick(SEAT.preparer, kit);
		expect(textOf(copy)).toContain(words(`${NAME[kit]}'s`));
		expect(heard(copy)).toContain(words(`${NAME[kit]}'s`));
	});

	// A stand-in's screen used to say who they were acting for, or why. The who-line and the
	// finished demand line say it now.
	it('never says who acts in whose place, on any seat of the steps that did', () => {
		const liaise = (component: Component<any>, phase: string, seat: Seat, copyOf?: Seat) => {
			const plan = {
				id: PLAN_ID,
				plan_type: 'clandestinely_liaise',
				status: 'resolving',
				preparer_id: SEAT.preparer,
				resolution_data: JSON.stringify({ liaise: { partner_id: kit, phase } }),
			};
			const ctx = ctxFor(plan, seat, { demand: true, copyOf });
			const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
			return textOf(
				render(component, {
					context: screenOf(ctx.currentPlayerID, ctx.copy),
					props: { ctx, plan: plan as never, seats },
				}).body,
			);
		};
		const rumorHide = (seat: Seat, copyOf?: Seat) =>
			panel(
				SpreadRumorsPanel,
				'spread_rumors',
				{
					spread_rumors: { pre_roll_done: true, rumor_text: 'x' },
					make_mar_choices: [{ option: 'hide_source' }],
					choice_submitted: true,
				},
				seat,
				{ demand: true, copyOf, ...made('make') },
				{ target_asset_id: 5 },
			);
		const steps = (seat: Seat, copyOf?: Seat) => [
			liaise(TogetherAtLast, 'together_at_last', seat, copyOf),
			liaise(SecretsWeKeep, 'secrets_we_keep', seat, copyOf),
			liaise(ThingsWeShare, 'things_we_share', seat, copyOf),
			rumorHide(seat, copyOf),
			riposte({ seat, demand: true, copyOf }),
		];
		// Each seat's own screen, which is where a step's non-actor lines are drawn, and the copy of
		// the stand-in's. The who-line and the finished demand line are not in a step's own markup.
		for (const seat of SEATS) {
			const screens = [...steps(seat), ...(seat === SEAT.standIn ? [] : steps(seat, SEAT.standIn))];
			for (const t of screens) expect(t, NAME[seat]).not.toMatch(/Make Demands winner|side of this meeting/);
		}
	});

	// Each rewritten sentence, from the seats it differs for.
	const R = NAME[SEAT.preparer];
	const K = NAME[kit];
	const liaiseStep = (
		component: Component<any>,
		liaise: Record<string, unknown>,
		seat: Seat,
		demand: boolean,
	): string => {
		const plan = {
			id: PLAN_ID,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: SEAT.preparer,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({ liaise: { partner_id: kit, ...liaise } }),
		};
		const ctx = ctxFor(plan, seat, { demand });
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return render(component, {
			context: screenOf(ctx.currentPlayerID, ctx.copy),
			props: { ctx, plan: plan as never, seats },
		}).body;
	};
	const together = (seat: Seat, demand: boolean) =>
		textOf(liaiseStep(TogetherAtLast, { phase: 'together_at_last' }, seat, demand));
	const parting = (seat: Seat, demand: boolean) =>
		textOf(liaiseStep(WhenWillISeeYouAgain, { phase: 'when_will_i', redelay_reveal_id: 3 }, seat, demand));
	const secrets = (seat: Seat, demand: boolean, kept: number[] = []) =>
		liaiseStep(
			SecretsWeKeep,
			{ phase: 'secrets_we_keep', kept_secrets: kept.map((player_id) => ({ player_id })) },
			seat,
			demand,
		);
	const ask = (seek: Record<string, unknown>, seat: Seat, winners: { performSteps?: Seat } | boolean) =>
		panel(
			SeekAnswersPanel,
			'seek_answers',
			{
				seek_answers: { pre_roll_done: true, ...seek },
				make_mar_choices: [{ option: 'ask_question' }],
				choice_submitted: true,
			},
			seat,
			{ demand: winners, ...made('make') },
		);
	const rumor = (
		resolution: Record<string, unknown>,
		outcome: 'make' | 'mar',
		seat: Seat,
		demand: boolean,
		copyOf?: Seat,
	) =>
		panelHTML(
			SpreadRumorsPanel,
			'spread_rumors',
			{ spread_rumors: { pre_roll_done: true, rumor_text: 'x', counter_rumor_text: 'y' }, ...resolution },
			seat,
			{ demand, copyOf, ...made(outcome) },
			{ target_asset_id: 5 },
		);
	// HostPendingMar is drawn directly: it takes its own props, not the panel's context.
	const hostMar = (picked: 'break_self' | 'disagreement', seat: Seat) => {
		hostMarDraft.begin(PLAN_ID, SEAT.keeper, null);
		hostMarDraft.picked = picked;
		const t = textOf(
			render(HostPendingMar, {
				context: screenOf(seat),
				props: {
					plan: { id: PLAN_ID, preparer_id: SEAT.preparer } as never,
					players: PLAYERS as never,
					assets: [],
					unchosenHostMars: [SEAT.keeper],
					breakRefusal: null,
					blockedByOtherRoll: false,
					activeRollerID: null,
					onPlansChanged: () => {},
				},
			}).body,
		);
		hostMarDraft.picked = null;
		return t;
	};

	it.each([
		['the liaison to advance', () => together(SEAT.preparer, false), 'When both sides are ready, advance the liaison.'],
		[
			'the liaison to advance, stand-in',
			() => together(SEAT.standIn, true),
			'When both sides are ready, advance the liaison.',
		],
		['who will advance', () => together(kit, false), `Once both sides are ready, ${R} will advance the liaison.`],
		[
			'who will advance, demanded',
			() => together(kit, true),
			`Once both sides are ready, ${NAME[SEAT.standIn]} will advance`,
		],
		['the parting resolves', () => parting(SEAT.preparer, false), 'resolves as soon as both sides have revealed.'],
		[
			'the parting resolves, stand-in',
			() => parting(SEAT.standIn, true),
			'resolves as soon as both sides have revealed.',
		],
		['a kept secret', () => textOf(secrets(SEAT.preparer, false, [SEAT.preparer])), "You've committed a secret."],
		[
			'a kept secret, stand-in',
			() => textOf(secrets(SEAT.standIn, true, [SEAT.preparer])),
			"You've committed a secret.",
		],
		['the question label', () => ask({ current_ask_vetoed_target_id: kit }, SEAT.preparer, false), `Question for ${K}`],
		[
			'the question label, stand-in',
			() => ask({ current_ask_vetoed_target_id: kit }, SEAT.standIn, true),
			`Question for ${K}`,
		],
		[
			'the pending question',
			() => ask({ pending_question: { target_id: kit, question: 'q', vetoable: false } }, SEAT.preparer, false),
			`The question for ${K}, to answer:`,
		],
		[
			'the pending question, stand-in',
			() => ask({ pending_question: { target_id: kit, question: 'q', vetoable: false } }, SEAT.standIn, true),
			`The question for ${K}, to answer:`,
		],
		// A stand-in who is also the one asked reads a name: "ask them another" is not about "you".
		[
			'a veto by the stand-in',
			() => ask({ current_ask_vetoed_target_id: kit }, kit, { performSteps: kit }),
			`vetoed by ${K} — ask them another`,
		],
		[
			'a host with nothing to break',
			() => hostMar('break_self', SEAT.preparer),
			'Your main character has nothing left to break.',
		],
		[
			'a host with nothing to break, stand-in',
			() => hostMar('break_self', SEAT.standIn),
			`${R}'s main character has nothing left to break.`,
		],
		[
			'a host with no peers',
			() => hostMar('disagreement', SEAT.preparer),
			'Your retinue has no peers to set in the center.',
		],
		[
			'a host with no peers, stand-in',
			() => hostMar('disagreement', SEAT.standIn),
			`${R}'s retinue has no peers to set in the center.`,
		],
		[
			'a preparer with nothing to break',
			() => spMar('break_self', { assets: [] })(SEATED.own),
			'Your assets have nothing left to break.',
		],
		[
			'a preparer with nothing to break, stand-in',
			() => spMar('break_self', { assets: [] })(SEATED.standIn),
			`${R}'s assets have nothing left to break.`,
		],
	])('says %s', (_, draw, line) => {
		expect(draw()).toContain(line);
	});

	it('labels the box "Question" while nobody is picked, on every seat that asks', () => {
		for (const [seat, demand] of [
			[SEAT.preparer, false],
			[SEAT.standIn, true],
		] as const) {
			const html = panelHTML(
				SeekAnswersPanel,
				'seek_answers',
				{
					seek_answers: { pre_roll_done: true },
					make_mar_choices: [{ option: 'ask_question' }],
					choice_submitted: true,
				},
				seat,
				{ demand, ...made('make') },
			).replace(/<!--.*?-->/g, '');
			expect(html).toMatch(/<span>\s*Question\s*<\/span>\s*<textarea/);
		}
	});

	it('asks what happened at the meeting, on every seat that writes it', () => {
		for (const html of [secrets(SEAT.preparer, false), secrets(SEAT.standIn, true)]) {
			expect(html).toContain('placeholder="What happened at the meeting? Write it as you would on the underside."');
		}
	});

	it('names the counter-rumor\'s author, "your" only to them', () => {
		const pick = (seat: Seat) => textOf(rumor({}, 'mar', seat, false));
		expect(pick(kit)).toContain('the subject of your counter-rumor.');
		expect(pick(SEAT.preparer)).toContain(`the subject of ${K}'s counter-rumor.`);
	});

	it("names whose assets the hide option's stepper is about, to a screen reader too", () => {
		expect(rumor({}, 'make', SEAT.preparer, false)).toMatch(/aria-label="[^"]*one of your assets/);
		expect(rumor({}, 'make', SEAT.standIn, true)).toMatch(new RegExp(`aria-label="[^"]*one of ${R}'s assets`));
	});

	it('tells a player who is not acting that the character stays unnamed', () => {
		const after = { make_mar_choices: [{ option: 'hide_source' }], choice_submitted: true };
		expect(textOf(rumor(after, 'make', SEAT.keeper, false))).toContain(`${R}'s character stays unnamed at court`);
		expect(textOf(rumor(after, 'make', SEAT.preparer, false))).not.toContain('stays unnamed at court');
	});
});
