import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screenOf } from './standInFixture';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import SeekAnswersPanel from './SeekAnswersPanel.svelte';
import { seekScene } from './seek/shared';
import SpreadRumorsPanel from './SpreadRumorsPanel.svelte';
import { shouldFetchSecretDraft } from './rumors/shared';
import ThingsWeShare from './liaise/ThingsWeShare.svelte';
import BoutsPhase from './duel/BoutsPhase.svelte';
import DiceRollPanel from '../DiceRollPanel.svelte';
import { SECRET_COUNTS_KEY } from '#lib/assets/secretCountsContext.js';
import { clStateOf, liaiseSeats } from './liaise/shared';
import ClandestinelyLiaisePanel from './ClandestinelyLiaisePanel.svelte';
import type { PlanContext } from './types';
import { viewerOf } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// Round 16, hidden information. A watcher's copy is drawn AS the first waiting player, so a
// piece of code that decides "this is my card, so show its underside" from the player it is
// drawing as would show the watcher what only the actor may read. The server already masks the
// payload per viewer (a secret's text, a duel's stakes and dice, a vote before its reveal); what
// must hold on the client is that nothing is decided from the drawn-as id and then drawn from
// anything but the viewer's OWN payload. These pin it, step by step.

const ACTOR = 1; // the first player the game waits on
const VIEWER = 2; // the watcher
const PLAYERS = [
	{ id: ACTOR, display_name: 'ravi' },
	{ id: VIEWER, display_name: 'sol' },
	{ id: 3, display_name: 'mei' },
];
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const asset = (id: number, name: string, owner_id: number, extra: Record<string, unknown> = {}) => ({
	id,
	name,
	owner_id,
	asset_type: 'resource',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [] as unknown[],
	...extra,
});

function ctxFor(plan: object, viewer: number, extra: Partial<PlanContext> = {}): PlanContext {
	return {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan] as never,
		assets: [] as never,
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
		...extra,
	} as PlanContext;
}

describe('the copy keeps the real viewer', () => {
	it('draws as the actor and remembers who is looking', () => {
		const c = copyContext(ctxFor({}, VIEWER), ACTOR);
		expect(c.currentPlayerID).toBe(ACTOR);
		expect(c.viewerID).toBe(VIEWER);
		expect(c.copy).toBe(true);
		expect(viewerOf(c)).toBe(VIEWER);
	});

	it("is the viewer's own context when there is no one to copy", () => {
		const own = ctxFor({}, VIEWER);
		expect(copyContext(own, null)).toBe(own);
		expect(viewerOf(own)).toBe(VIEWER);
		expect(own.copy ?? false).toBe(false);
	});

	it('does not stack: copying a copy keeps the first viewer', () => {
		const c = copyContext(copyContext(ctxFor({}, VIEWER), ACTOR), 3);
		expect(viewerOf(c)).toBe(VIEWER);
	});
});

describe('Seek Answers: which assets the actor may ask to see the secrets of', () => {
	// ravi (the actor) cannot read bob's asset's secret; the viewer (sol) CAN, so for the viewer
	// the asset has no secret left unknown. The copy must list what ravi's screen lists, and may
	// not use sol's known counts to decide it (nor print any secret text).
	const plan = {
		id: 9,
		plan_type: 'seek_answers',
		status: 'resolving',
		preparer_id: ACTOR,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({
			seek_answers: { pre_roll_done: true },
			make_mar_choices: [{ option: 'reveal_secret', player_id: ACTOR }],
			choice_submitted: true,
		}),
	};
	const assets = [
		asset(50, 'The Hidden Ledger', 3, { secret_count: 1 }),
		asset(51, 'Nothing To See', 3, { secret_count: 0 }),
	];
	const sceneFor = (viewer: number, copyOf: number | null, known: (id: number) => number) =>
		seekScene(
			copyContext(
				ctxFor(plan, viewer, {
					assets: assets as never,
					rollOutcome: 'make',
					activeRoll: { id: 4, plan_id: 9, status: 'resolved', result: 3, difficulty: 2 } as never,
				}),
				copyOf,
			),
			plan as never,
			known,
		);
	const names = (sc: ReturnType<typeof seekScene>) => sc.revealableAssets.map((a) => a.name);

	it("is, on the actor's own screen, what the actor cannot yet read", () => {
		// ravi has read nothing: the asset with a secret is on offer, the empty one is not.
		expect(names(sceneFor(ACTOR, null, () => 0))).toEqual(['The Hidden Ledger']);
		// …and once ravi has read it, it is not (revealing it again would do nothing).
		expect(names(sceneFor(ACTOR, null, () => 1))).toEqual([]);
	});

	it('lists the asset by existence in a copy, whatever the viewer already reads', () => {
		// The viewer (sol) has read the one secret on it already: known = 1 = secret_count. Deciding
		// the actor's list from that would drop an asset the actor's own screen lists.
		expect(names(sceneFor(VIEWER, ACTOR, () => 1))).toEqual(['The Hidden Ledger']);
		expect(names(sceneFor(VIEWER, ACTOR, () => 0))).toEqual(['The Hidden Ledger']);
	});

	it('draws no secret text in the picker, whichever way it is drawn', () => {
		const html = render(SeekAnswersPanel, {
			props: {
				ctx: copyContext(
					ctxFor(plan, VIEWER, {
						assets: assets.map((a) => ({ ...a, secret_text: 'UNDERSIDE-WORDS' })) as never,
						rollOutcome: 'make',
						activeRoll: { id: 4, plan_id: 9, status: 'resolved', result: 3, difficulty: 2 } as never,
					}),
					ACTOR,
				),
				plan: plan as never,
				mode: 'resolve',
			},
		}).body;
		expect(textOf(html)).not.toContain('UNDERSIDE-WORDS');
	});

	it("the rule is in the code: a copy never filters by the viewer's own known counts", () => {
		const src = readFileSync(join(__dirname, 'seek/shared.ts'), 'utf8');
		expect(src).toContain('isPreparer && !ctx.copy ? hiddenCount(a, known(a.id)) > 0 : a.secret_count > 0');
	});
});

describe('Spread Rumors: the draft of a kept-secret rumor', () => {
	// The draft lives in a Secret the actor wrote and may read; a copy never asks for it, so the
	// text box shows empty (resolution has no live drafts), whatever the viewer may be granted.
	it("is asked for on the preparer's own screen only, never in a copy", () => {
		expect(shouldFetchSecretDraft(false, true, true)).toBe(true);
		expect(shouldFetchSecretDraft(true, true, true)).toBe(false); // a copy, drawn as the preparer
		expect(shouldFetchSecretDraft(false, false, true)).toBe(false);
		expect(shouldFetchSecretDraft(false, true, false)).toBe(false);
	});

	it("draws the rumor box empty in a copy, whatever the plan's blanked note and secret ids say", () => {
		const plan = {
			id: 9,
			plan_type: 'spread_rumors',
			status: 'resolving',
			preparer_id: ACTOR,
			preparation_notes: null,
			resolution_data: JSON.stringify({ spread_rumors: { is_secret: true, secret_asset_id: 70, secret_id: 5 } }),
		};
		const html = render(SpreadRumorsPanel, {
			props: {
				ctx: copyContext(ctxFor(plan, VIEWER, { assets: [asset(70, 'Holder', ACTOR)] as never }), ACTOR),
				plan: plan as never,
				mode: 'resolve',
			},
		}).body;
		expect(html).toContain('<textarea');
		expect(html).not.toMatch(/<textarea[^>]*>[^<]+<\/textarea>/);
	});
});

describe('Clandestinely Liaise: Secrets We Keep', () => {
	// The meeting written under a secret is text no payload carries to anyone but its author. If a
	// server (or a future field) put it on a kept-secret entry, the box must still not draw it, and
	// the copy's box starts empty like the actor's.
	const LEAK = 'THE-MEETING-WORDS-NOBODY-MAY-READ';
	const plan = {
		id: 9,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: ACTOR,
		preparation_notes: 'a quiet word',
		resolution_data: JSON.stringify({
			liaise: {
				phase: 'secrets_we_keep',
				partner_id: VIEWER,
				preparer_peer_id: 70,
				partner_peer_id: 71,
				kept_secrets: [{ player_id: VIEWER, asset_id: 60, text: LEAK }],
			},
		}),
	};
	const draw = (viewer: number, copyOf: number | null) => {
		const ctx = copyContext(
			ctxFor(plan, viewer, {
				assets: [
					asset(60, 'Sol Seal', VIEWER),
					asset(61, 'Ravi Hold', ACTOR),
					asset(71, 'Lord Vane', VIEWER, { asset_type: 'peer' }),
				] as never,
			}),
			copyOf,
		);
		return render(ClandestinelyLiaisePanel, {
			context: screenOf(ctx.currentPlayerID, ctx.copy),
			props: { ctx, plan: plan as never, mode: 'resolve' },
		}).body;
	};

	it("draws the actor's own box, empty, in a copy", () => {
		const html = draw(VIEWER, ACTOR);
		expect(html).toContain('<textarea');
		expect(html).not.toMatch(/<textarea[^>]*>[^<]+<\/textarea>/);
	});

	it("never prints a kept secret's words, from either seat", () => {
		expect(draw(VIEWER, ACTOR)).not.toContain(LEAK);
		expect(draw(ACTOR, null)).not.toContain(LEAK);
		expect(draw(VIEWER, null)).not.toContain(LEAK);
	});
});

describe('the roll: a vote before its reveal', () => {
	// The server sends a vote to its owner only until the reveal. Even if another player's vote arrived,
	// the panel names only the viewer's own, and the panel is not drawn from the copy context at all.
	const draw = (viewer: number) =>
		render(DiceRollPanel, {
			props: {
				roll: {
					id: 9,
					game_id: 1,
					plan_id: 1,
					row_number: 5,
					is_shake_up: false,
					actor_id: ACTOR,
					difficulty: 3,
					adjusted_difficulty: null,
					result: null,
					outcome: null,
					stage: 'voting',
				} as never,
				dice: [],
				votes: [
					{ player_id: ACTOR, vote: 1 },
					{ player_id: VIEWER, vote: -1 },
				] as never,
				participants: [],
				bankedDice: [],
				assets: [],
				currentPlayerID: viewer,
				players: PLAYERS as never,
				heading: null,
				heldDecisions: [],
			},
		}).body;

	it("shows a viewer their own vote and nobody else's", () => {
		const mine = textOf(draw(VIEWER));
		expect(mine).toContain('You voted −1 (easier)');
		expect(mine).not.toContain('+1 (harder)');
		const theirs = textOf(draw(3)); // mei did not vote: she reads no one's
		expect(theirs).not.toContain('You voted');
		expect(theirs).not.toContain('(harder)');
		expect(theirs).not.toContain('(easier)');
	});

	it('is not built from the drawn-as id', () => {
		const src = readFileSync(join(__dirname, '..', 'DiceRollPanel.svelte'), 'utf8');
		expect(src).not.toContain('copyContext');
		expect(src).not.toContain('viewerOf');
	});
});

describe('the duel: dice and stakes', () => {
	// ravi (ACTOR) is the one whose turn it is; sol (VIEWER) watches. The stakes sol holds are what sol's own
	// fetch returned: his own die readable, ravi's masked. Even a leaked value for ravi's must not show.
	const stake = (id: number, player_id: number, die: number | null) => ({
		id,
		plan_id: 9,
		player_id,
		asset_id: 70 + id,
		is_resolved: false,
		is_winner: null,
		hidden_die: die,
	});
	const ravi = [stake(1, ACTOR, 6), stake(2, ACTOR, 6)]; // 6 is a leak the server never sends
	const sol = [stake(3, VIEWER, 4), stake(4, VIEWER, 2)];
	const draw = (viewer: number, context?: ReturnType<typeof screenOf>) =>
		render(BoutsPhase, {
			context,
			props: {
				plan: {
					id: 9,
					plan_type: 'propose_duel',
					status: 'resolving',
					preparer_id: ACTOR,
					target_player_id: VIEWER,
				} as never,
				duelRes: {
					duelType: 'arms',
					phase: 'bouts',
					initiativeID: ACTOR,
					prepChampID: null,
					targChampID: null,
					prepChampDeclared: true,
					targChampDeclared: true,
					currentBout: 0,
				},
				players: PLAYERS as never,
				assets: [
					asset(71, 'R1', ACTOR),
					asset(72, 'R2', ACTOR),
					asset(73, 'S1', VIEWER),
					asset(74, 'S2', VIEWER),
				] as never,
				currentPlayerID: ACTOR,
				viewerID: viewer,
				amParticipant: true,
				preparerStakes: ravi as never,
				targetStakes: sol as never,
				bouts: [],
				myUnresolvedStakes: [],
				onPlansChanged: () => {},
				onRefresh: () => {},
			},
		}).body;
	// A rolled die draws its face; a hidden one draws the die mark and says "hidden die".
	const faces = (html: string) =>
		[...html.matchAll(/class="face[^"]*"[^>]*>(?:<!--[^>]*-->)*\s*(\d)/g)].map((m) => m[1]!);

	it("a copy of ravi's turn shows sol his own faces and ravi's as hidden", () => {
		const html = draw(VIEWER);
		expect(faces(html).sort()).toEqual(['2', '4']);
		expect(html).not.toMatch(/die 6\b/);
		expect(textOf(html)).not.toMatch(/\b6\b/);
	});

	it('labels a die under a stake by its owner\'s name in a copy, "Your" only on their own screen', () => {
		// The dice under stakes speak only to a screen reader. sol watches a copy of ravi's turn.
		const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*die under [^"]*)"/g)].map((m) => m[1]!);
		const own = labels(draw(VIEWER, screenOf(VIEWER)));
		expect(own.filter((l) => l.startsWith('Your '))).toHaveLength(2);
		const copy = labels(draw(VIEWER, screenOf(ACTOR, true)));
		expect(copy.filter((l) => l.startsWith('Your '))).toEqual([]);
		expect(copy.filter((l) => l.startsWith("sol's "))).toHaveLength(2);
	});

	it('a bystander reads no face at all', () => {
		expect(faces(draw(3))).toEqual([]);
	});

	it("ravi's own screen, drawn as himself, shows him his own", () => {
		const html = draw(ACTOR);
		expect(faces(html).sort()).toEqual(['6', '6']);
	});
});

describe('Things We Share: which assets "look at partner\'s secrets" offers', () => {
	// ravi picks, from sol's assets. sol's Hidden Ledger holds one secret that the VIEWER (mei) already reads;
	// the copy must list what ravi's screen lists (by existence), not hide it by what mei knows.
	const plan = {
		id: 9,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: ACTOR,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ liaise: { phase: 'things_we_share', partner_id: VIEWER } }),
	};
	const draw = (viewer: number, copyOf: number | null, known: number) => {
		const ctx = copyContext(
			ctxFor(plan, viewer, { assets: [asset(80, 'Hidden Ledger', VIEWER, { secret_count: 1 })] as never }),
			copyOf,
		);
		const seats = liaiseSeats(ctx, plan as never, clStateOf(plan as never));
		return textOf(
			render(ThingsWeShare, {
				props: { ctx, plan: plan as never, seats, initialChoice: 'look_at_secret' },
				context: new Map<symbol, unknown>([
					[SECRET_COUNTS_KEY, { known: () => known }],
					...screenOf(ctx.currentPlayerID, ctx.copy),
				]),
			}).body,
		);
	};

	it('lists the asset in a copy whatever the viewer reads, and shows no secret text', () => {
		expect(draw(3, ACTOR, 1)).toContain('Hidden Ledger');
		expect(draw(3, ACTOR, 0)).toContain('Hidden Ledger');
		expect(draw(3, ACTOR, 1)).not.toMatch(/the secret reads|underside reads/i);
	});

	it("on ravi's own screen it follows what ravi reads", () => {
		expect(draw(ACTOR, null, 0)).toContain('Hidden Ledger');
		expect(draw(ACTOR, null, 1)).not.toContain('Hidden Ledger');
	});
});

describe('Liaise: "When will I see you again" reveal, drawn as the actor', () => {
	// The reveal's faces are hidden until it completes; the copy draws the actor's own empty input and loads
	// the reveal through the VIEWER's request (masked by the server), so no face is in the markup.
	const plan = {
		id: 9,
		plan_type: 'clandestinely_liaise',
		status: 'resolving',
		preparer_id: ACTOR,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({
			liaise: { phase: 'when_will_i_see_you_again', partner_id: VIEWER, redelay_reveal_id: 55 },
		}),
	};
	// The reveal input listens for window events, which a server render has none of.
	beforeAll(() => {
		(globalThis as { window?: unknown }).window = { addEventListener() {}, removeEventListener() {} };
	});
	afterAll(() => {
		delete (globalThis as { window?: unknown }).window;
	});

	it("draws the actor's prompt and no submitted face", () => {
		const html = render(ClandestinelyLiaisePanel, {
			props: { ctx: copyContext(ctxFor(plan, 3), ACTOR), plan: plan as never, mode: 'resolve' },
		}).body;
		expect(textOf(html)).toContain('Each side of the meeting reveals a die');
		expect(textOf(html)).not.toMatch(/revealed (a )?\d|rolled a \d/i);
	});

	it("loads the reveal through the viewer's own request, not the context", () => {
		const src = readFileSync(join(__dirname, 'SimultaneousRevealInput.svelte'), 'utf8');
		expect(src).toContain('await loadReveal(revealID)'); // the viewer's own request, masked by the server
		expect(src).not.toContain('copyContext');
	});
});
