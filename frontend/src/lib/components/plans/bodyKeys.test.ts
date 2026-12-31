// Which body each plan panel draws, as a key: the card settles the next one in when it changes right
// after the viewer's own move (shared/StepCell.svelte). So it must change exactly when a different body
// takes the place of the old one, and never when a line in the same body is ticked off.

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plan } from '#lib/api/index.js';
import { parseSpreadRumorsData } from '#lib/plans/resolutionData/spread_rumors.js';
import { demandNarrationOpen } from '#lib/plans/resolutionData/make_demands.js';
import { PLAYERS, SEAT } from './standInFixture';
import { choicesCommitted, parseResolutionData } from './shared';
import type { PlanContext } from './types';
import { courtiersBody, courtiersScene } from './courtiers/shared';
import { decreeBody, decreeScene } from './decree/shared';
import { demandBody } from './demand/shared';
import { duelBody } from './duel/shared';
import { chronicleBody, chronicleScene } from './histories/shared';
import { introductionsBody, introductionsScene } from './introductions/shared';
import { clStateOf, liaiseBody, liaiseSeats } from './liaise/shared';
import { propagandaBody, propagandaScene } from './propaganda/shared';
import { rumorBody, rumorScene } from './rumors/shared';
import { seekBody, seekScene } from './seek/shared';

/** A moment of a resolving plan: its data, and how its roll stands. */
interface At {
	data?: Record<string, unknown>;
	/** The dice are out, or their outcome. */
	roll?: 'out' | 'make' | 'mar';
	viewer?: number;
}

function table(planType: string, at: At): { ctx: PlanContext; plan: Plan } {
	const plan = {
		id: 9,
		plan_type: planType,
		status: 'resolving',
		preparer_id: SEAT.preparer,
		target_player_id: SEAT.other,
		resolution_data: JSON.stringify(at.data ?? {}),
	} as unknown as Plan;
	const outcome = at.roll === 'make' || at.roll === 'mar' ? at.roll : null;
	const ctx = {
		plans: [plan],
		assets: [],
		players: PLAYERS,
		rankings: [],
		currentPlayerID: at.viewer ?? SEAT.preparer,
		rollActive: at.roll === 'out',
		rollOutcome: outcome,
		activeRoll: at.roll ? { id: 4, plan_id: 9, result: outcome ? 2 : null, difficulty: 3 } : null,
		copy: false,
	} as unknown as PlanContext;
	return { ctx, plan };
}

const KEYS: Record<string, (at: At) => string> = {
	chronicle(at) {
		const { ctx, plan } = table('chronicle_histories', at);
		return chronicleBody(chronicleScene(ctx, plan), ctx.rollOutcome);
	},
	courtiers(at) {
		const { ctx, plan } = table('exchange_courtiers', at);
		return courtiersBody(courtiersScene(ctx, plan), ctx.rollActive, ctx.rollOutcome);
	},
	decree(at) {
		const { ctx, plan } = table('propose_decree', at);
		return decreeBody(decreeScene(ctx, plan), ctx.rollOutcome);
	},
	demands(at) {
		const { ctx, plan } = table('make_demands', at);
		return demandBody(demandNarrationOpen(plan, ctx.activeRoll), ctx.rollOutcome);
	},
	duel(at) {
		const { plan } = table('propose_duel', at);
		return duelBody(true, parseResolutionData(plan).duel?.phase ?? '');
	},
	introductions(at) {
		const { ctx, plan } = table('make_introductions', at);
		return introductionsBody(introductionsScene(ctx, plan), ctx.rollOutcome);
	},
	liaise(at) {
		const { ctx, plan } = table('clandestinely_liaise', at);
		const cl = clStateOf(plan);
		return liaiseBody(true, liaiseSeats(ctx, plan, cl), cl.phase);
	},
	propaganda(at) {
		const { ctx, plan } = table('spread_propaganda', at);
		return propagandaBody(propagandaScene(ctx, plan), ctx.rollOutcome);
	},
	rumors(at) {
		const { ctx, plan } = table('spread_rumors', at);
		const sr = parseSpreadRumorsData(plan);
		const scene = rumorScene(ctx, plan, sr);
		const choicesDone = choicesCommitted(parseResolutionData(plan));
		return rumorBody({
			preRollDone: (sr.pre_roll_done ?? false) || ctx.activeRoll != null || choicesDone,
			choicesDone,
			mar: scene.mar,
			isActor: scene.isActor,
			countered: !!sr.counter_rumor_text,
			consentAsked: sr.pending_take_consent != null,
			rollOutcome: ctx.rollOutcome,
			choosingAssets: false,
		});
	},
	seek(at) {
		const { ctx, plan } = table('seek_answers', at);
		const scene = seekScene(ctx, plan, () => 0);
		return seekBody(scene, ctx.rollOutcome, ctx.currentPlayerID);
	},
};

/** An Exchange Courtiers whose fair trade was turned down, so it rolls. */
const traded = { fair_trade_asset_id: 5, fair_trade_accepted: false };
const picked = [{ option: 'leverage_target', player_id: null }];
const drafts = [
	{ id: 'a', name: 'Ada' },
	{ id: 'b', name: 'Bo' },
];
const introMake = (arrivals: unknown[] = []) => ({
	choice_submitted: true,
	make_introductions: { peer_count: 2, drafts, make_pending: true, arrivals },
});
const introMar = (outcomes: unknown[]) => ({
	choice_auto_applied: true,
	make_introductions: { peer_count: 2, drafts, mar_pending: true, mar_outcomes: outcomes },
});

/** [plan, what happened, before, after, the two keys]: equal keys stay still, different ones settle. */
const STEPS: [string, string, At, At, [string, string]][] = [
	['chronicle', 'the roll is cast', {}, { data: { chronicle_histories: { invoke_phase_closed: true } } }, ['cast', '']],
	[
		'chronicle',
		'one make pick of several is spent',
		{ data: { chronicle_histories: { invoke_phase_closed: true, make_budget: 3 } }, roll: 'make' },
		{
			data: { chronicle_histories: { invoke_phase_closed: true, make_budget: 3, make_choices_done: 1 } },
			roll: 'make',
		},
		['make', 'make'],
	],
	[
		'courtiers',
		'the offer is made',
		{},
		{ data: { exchange_courtiers: { fair_trade_asset_id: 5 } } },
		['offer', 'answer'],
	],
	[
		'courtiers',
		'the picks are committed',
		{ roll: 'make', data: { exchange_courtiers: traded } },
		{ roll: 'make', data: { exchange_courtiers: traded, choice_submitted: true } },
		['pick', 'resolving'],
	],
	['decree', 'the debate starts', {}, { data: { propose_decree: { debate_started: true } } }, ['open', 'debate']],
	[
		'decree',
		'one amendment of two is in',
		{ roll: 'mar', data: { propose_decree: { outcome: 'mar', amendment_order: [1, 4] } } },
		{ roll: 'mar', data: { propose_decree: { outcome: 'mar', amendment_order: [1, 4], amended_by: [1] } } },
		['amend', 'amend'],
	],
	[
		'decree',
		'the last amendment is in',
		{ roll: 'mar', data: { propose_decree: { outcome: 'mar', amendment_order: [1], amended_by: [] } } },
		{ roll: 'mar', data: { propose_decree: { outcome: 'mar', amendment_order: [1], amended_by: [1] } } },
		['amend', 'addendum'],
	],
	['demands', 'the narration is done', {}, { data: { make_demands: { narration_done: true } } }, ['cast', '']],
	[
		'demands',
		'an option is drafted',
		{ roll: 'make' },
		{ roll: 'make', data: { make_demands: { draft_choices: [{ option: 'keep_assets', player_id: 1 }] } } },
		['draft', 'draft'],
	],
	[
		'duel',
		'a bout is declared',
		{ data: { duel: { phase: 'bouts', current_bout: 0 } } },
		{ data: { duel: { phase: 'bouts', current_bout: 1 } } },
		['bouts', 'bouts'],
	],
	['duel', 'both sides have staked', {}, { data: { duel: { phase: 'bouts' } } }, ['setup', 'bouts']],
	[
		'introductions',
		'one newcomer arrives and the next is owed',
		{ roll: 'make', data: introMake() },
		{ roll: 'make', data: introMake([{ draft_id: 'a', asset_id: 7 }]) },
		['arrival:a', 'arrival:b'],
	],
	[
		'introductions',
		'one fate of two is chosen',
		{ roll: 'mar', data: introMar([]) },
		{ roll: 'mar', data: introMar([{ draft_id: 'a', kind: 'delayed', done: true }]) },
		['fates:a', 'fates:b'],
	],
	[
		'introductions',
		'one owed marginalia of two is written',
		{ roll: 'mar', data: introMar(drafts.map((d) => ({ draft_id: d.id, author_player_id: 1, done: false }))) },
		{
			roll: 'mar',
			data: introMar(drafts.map((d) => ({ draft_id: d.id, author_player_id: 1, done: d.id === 'a' }))),
		},
		['fates:written', 'fates:written'],
	],
	[
		'liaise',
		'one share of two is in',
		{ data: { liaise: { phase: 'secrets_we_keep', partner_id: 4 } } },
		{ data: { liaise: { phase: 'secrets_we_keep', partner_id: 4, share_submitter_ids: [1] } } },
		['secrets_we_keep', 'secrets_we_keep'],
	],
	[
		'liaise',
		'the meeting moves on',
		{ data: { liaise: { phase: 'together_at_last', partner_id: 4 } } },
		{ data: { liaise: { phase: 'secrets_we_keep', partner_id: 4 } } },
		['together_at_last', 'secrets_we_keep'],
	],
	['propaganda', 'the message is stated', {}, { data: { spread_propaganda: { pre_roll_done: true } } }, ['cast', '']],
	[
		'propaganda',
		'the mar picks are committed',
		{ roll: 'mar' },
		{ roll: 'mar', data: { choice_submitted: true } },
		['pick', 'after'],
	],
	[
		'rumors',
		'the counter-rumor is written',
		{ roll: 'mar' },
		{ roll: 'mar', data: { spread_rumors: { counter_rumor_text: 'x' } } },
		['counter', 'pick'],
	],
	[
		'rumors',
		'consent is asked',
		{ roll: 'make' },
		{ roll: 'make', data: { spread_rumors: { pending_take_consent: { asset_ids: [1] } } } },
		['pick', 'consent'],
	],
	[
		'rumors',
		'the source is hidden, a step still owed',
		{ roll: 'make', data: { make_mar_choices: picked } },
		{ roll: 'make', data: { make_mar_choices: picked, spread_rumors: { hide_source_done: 1 } } },
		['after', 'after'],
	],
	['seek', 'the roll is cast', {}, { data: { seek_answers: { pre_roll_done: true } } }, ['cast', '']],
	[
		'seek',
		'the picks are committed',
		{ roll: 'make' },
		{ roll: 'make', data: { make_mar_choices: picked } },
		['pick', 'after'],
	],
	[
		'seek',
		'one pick of the list is carried out',
		{ roll: 'make', data: { make_mar_choices: picked } },
		{ roll: 'make', data: { make_mar_choices: picked, seek_answers: { reveal_secret_done: 1 } } },
		['after', 'after'],
	],
];

describe('the body each plan panel draws', () => {
	it.each(STEPS)('%s: %s', (plan, _what, before, after, keys) => {
		const key = KEYS[plan]!;
		expect([key(before), key(after)]).toEqual(keys);
	});

	it('is nothing for a liaison the viewer has no part in', () => {
		expect(KEYS.liaise!({ viewer: SEAT.keeper, data: { liaise: { phase: 'together_at_last' } } })).toBe('');
	});
});

describe('each step hands its key to the box that settles it', () => {
	const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8');
	const cards = readdirSync(import.meta.dirname)
		.filter((f) => f.endsWith('Panel.svelte') && read(f).includes('<ResolvingCard'))
		.sort();
	// Each card with more than one body, and the function that keys it.
	const keys: Record<string, string> = {
		'ChronicleHistoriesPanel.svelte': 'chronicleBody',
		'ClandestinelyLiaisePanel.svelte': 'liaiseBody',
		'ExchangeCourtiersPanel.svelte': 'courtiersBody',
		'MakeDemandsPanel.svelte': 'demandBody',
		'MakeIntroductionsPanel.svelte': 'introductionsBody',
		'ProposeDecreePanel.svelte': 'decreeBody',
		'ProposeDuelPanel.svelte': 'duelBody',
		'SeekAnswersPanel.svelte': 'seekBody',
		'SpreadPropagandaPanel.svelte': 'propagandaBody',
		'SpreadRumorsPanel.svelte': 'rumorBody',
	};

	it('every plan card but the two with a single body', () => {
		const keyed = cards.filter((f) => /<ResolvingCard\b[^>]*\sstep=\{body\}/.test(read(f)));
		expect(keyed).toEqual(Object.keys(keys));
		expect(cards.filter((f) => !keyed.includes(f))).toEqual(['HostFestivityPanel.svelte', 'ReAimPanel.svelte']);
	});

	it.each(Object.entries(keys))("%s: the key is its plan's, %s", (file, key) => {
		expect(read(file)).toMatch(new RegExp(`const body = (?:\\$derived\\(\\s*)?[^\\n]*\\b${key}\\(`));
	});

	it('and the Shake-Up', () => {
		const view = read('../phases/ShakeUpView.svelte');
		expect(view).toMatch(/const drawnBody = \$derived\(shakeUpBody\(/);
		expect(view).toMatch(/<StepCell\b[^>]*\sstep=\{drawnBody\}/);
	});
});
