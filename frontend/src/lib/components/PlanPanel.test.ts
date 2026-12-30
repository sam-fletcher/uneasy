import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import PlanPanel from './PlanPanel.svelte';

// PlanPanel hands the resolving plan's panel the shared context and the step frame. The table
// holds ONE active roll per row, and a Host Festivity's duel shares the festivity's row, so
// the roll on the page may be another plan's. Rendered through svelte/server with the lazy
// panel swapped for a probe that says what it was handed.
vi.mock('./plans/LazyPlanPanel.svelte', async () => ({
	default: (await import('./PlanPanelProbe.svelte')).default,
}));

beforeAll(() => {
	vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
});
afterAll(() => {
	vi.unstubAllGlobals();
});

const plan = (id: number, plan_type: string, data: object = {}) => ({
	id,
	plan_type,
	status: 'resolving',
	preparer_id: 1,
	target_player_id: 2,
	resolution_data: JSON.stringify(data),
});
const FESTIVITY = plan(1, 'host_festivity', { festivity: { pending_duel_plan_id: 2 } });
const DUEL = plan(2, 'propose_duel', { duel: { phase: 'setup', duel_type: 'arms' } });
const roll = (id: number, plan_id: number | null, outcome: 'make' | 'mar' | null) => ({
	id,
	plan_id,
	outcome,
	stage: outcome ? 'resolved' : 'leverage',
});

const probe = (html: string) =>
	Object.fromEntries([...html.matchAll(/<p>(\w+)=([^<]*)<\/p>/g)].map((m) => [m[1], m[2]])) as Record<string, string>;

function renderPanel(activeRoll: ReturnType<typeof roll> | null, plans = [FESTIVITY, DUEL]) {
	const rollSnippet = createRawSnippet(() => ({ render: () => '<span>roll</span>' }));
	return probe(
		render(PlanPanel, {
			props: {
				gameID: 1,
				currentRow: 7,
				endingMode: null,
				plans: plans as never,
				planTokens: [],
				assets: [],
				players: [
					{ id: 1, display_name: 'alice' },
					{ id: 2, display_name: 'carol' },
				] as never,
				rankings: [],
				currentPlayerID: 2,
				isFocusPlayer: false,
				focusPlayerID: 1,
				rollActive: activeRoll != null && activeRoll.outcome == null,
				rollOutcome: activeRoll?.plan_id != null ? activeRoll.outcome : null,
				activeRoll: activeRoll as never,
				onRollCreated: () => {},
				onPlansChanged: () => {},
				onPlanPrepared: () => {},
				roll: activeRoll ? rollSnippet : null,
				rollOpen: activeRoll != null && activeRoll.outcome == null,
			},
		}).body,
	);
}

describe('PlanPanel: the Refresh heading', () => {
	// The Refresh row's heading wears the die before its word (16px, in the heading's gold).
	it('draws the die in front of the word Refresh, and nothing else in the heading', () => {
		const picker = createRawSnippet(() => ({ render: () => '<span>picker</span>' }));
		const body = render(PlanPanel, {
			props: {
				gameID: 1,
				currentRow: 7,
				endingMode: null,
				plans: [] as never,
				planTokens: [],
				assets: [],
				players: [
					{ id: 1, display_name: 'alice' },
					{ id: 2, display_name: 'carol' },
				] as never,
				rankings: [],
				currentPlayerID: 1,
				isFocusPlayer: true,
				focusPlayerID: 1,
				// The Refresh row sits in the preparation block, so the table must be preparing.
				prepEnabled: true,
				rollActive: false,
				rollOutcome: null,
				activeRoll: null as never,
				onRollCreated: () => {},
				onPlansChanged: () => {},
				onPlanPrepared: () => {},
				roll: null,
				rollOpen: false,
				refresh: { count: 1, max: 1, busy: false, onRefresh: () => {}, picker } as never,
			},
		}).body;
		expect(body).toMatch(
			/<h3 class="sub-heading refresh-heading[^"]*"[^>]*>(?:(?!<\/h3>)[\s\S])*?class="die-mark[^"]*"(?:(?!<\/h3>)[\s\S])*?Refresh<\/h3>/,
		);
	});
});

describe('PlanPanel: the preparation step’s first frame', () => {
	const answers = {
		player_id: 1,
		eligible: [
			{
				plan_type: 'seek_answers',
				category: 'knowledge',
				delay: 4,
				target_row: 11,
				finale_bonus: false,
				rank_mark: '',
				rank_shift: 0,
			},
		],
		ineligible: [],
	};
	const draw = (sentEligibility: typeof answers | null) =>
		render(PlanPanel, {
			props: {
				gameID: 1,
				currentRow: 7,
				endingMode: null,
				plans: [],
				planTokens: [],
				assets: [],
				players: [{ id: 1, display_name: 'alice' }] as never,
				rankings: [],
				currentPlayerID: 1,
				isFocusPlayer: true,
				focusPlayerID: 1,
				prepEnabled: true,
				sentEligibility: sentEligibility as never,
				rollActive: false,
				rollOutcome: null,
				onRollCreated: () => {},
				onPlansChanged: () => {},
				onPlanPrepared: () => {},
			},
		}).body;

	it('draws the plan rows from the answers the row state brought', () => {
		const body = draw(answers);
		expect(body).toContain('Seek Answers');
		expect(body).not.toContain('Checking eligibility');
	});

	it('waits for its own when none came', () => {
		const body = draw(null);
		expect(body).toContain('Checking eligibility');
		expect(body).not.toContain('Seek Answers');
	});
});

describe('PlanPanel: the roll a resolving plan is handed', () => {
	it('reads no outcome and no roll from the festivity guest’s resolved mar', () => {
		const seen = renderPanel(roll(50, 1, 'mar'));
		expect(seen.plan).toBe('2'); // the duel is the plan on screen
		expect(seen.outcome).toBe('none'); // it does not read the festivity's mar as its own result
		expect(seen.active).toBe('false');
		expect(seen.roll).toBe('none');
	});

	it('does not draw the festivity guest’s resolved roll on the duel’s card', () => {
		expect(renderPanel(roll(50, 1, 'mar')).drawn).toBe('false');
	});

	it('hands the duel its own roll, resolved: the outcome, and the roll drawn', () => {
		const seen = renderPanel(roll(51, 2, 'make'));
		expect(seen.outcome).toBe('make');
		expect(seen.roll).toBe('51');
		expect(seen.drawn).toBe('true');
	});

	it('hands the duel its own open roll as active, with no outcome yet', () => {
		const seen = renderPanel(roll(52, 2, null));
		expect(seen.active).toBe('true');
		expect(seen.outcome).toBe('none');
	});

	it('still draws an open roll that is another plan’s, but gives the plan no outcome or activity from it', () => {
		const seen = renderPanel(roll(53, 1, null));
		expect(seen.drawn).toBe('true');
		expect(seen.open).toBe('true');
		expect(seen.active).toBe('false');
		expect(seen.roll).toBe('none');
	});

	it('hands the festivity the roll back as its own once the duel is done', () => {
		const done = { ...DUEL, status: 'resolved' };
		const seen = renderPanel(roll(50, 1, 'mar'), [FESTIVITY, done]);
		expect(seen.plan).toBe('1');
		expect(seen.outcome).toBe('mar');
		expect(seen.drawn).toBe('true');
	});
});
