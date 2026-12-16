import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	activeWarPlans,
	dedupeWars,
	keepOpenWar,
	nameWarInTakeover,
	PEACE_VOTE_LABEL,
	peaceVoteLabel,
	warCanExist,
	warIsLater,
	warGateActive,
	warGatePlans,
	warOnScreen,
	choosesElsewhere,
	warPanelHidden,
	warsDraw,
} from './warGate';
import type { Plan, RowState, WarStateResponse } from '#lib/api/index.js';

// Minimal builders; only the fields the helpers read matter.
function plan(id: number, over: Partial<Plan> = {}): Plan {
	return { id, plan_type: 'make_war', status: 'resolved', row_number: 2, ...over } as Plan;
}
function war(originPlanID: number, over: Partial<WarStateResponse> = {}): WarStateResponse {
	return {
		war_id: originPlanID * 10,
		origin_plan_id: originPlanID,
		status: 'active',
		outstanding_costs: [],
		waits_on_older_war: false,
		open_claims: [],
		...over,
	} as WarStateResponse;
}
const owes = [{ payer_id: 1, opponent_id: 2 }];
const rs = (kind: string): RowState => ({ kind }) as RowState;

describe('warGateActive', () => {
	it('is true for the two war gates the war panel can discharge', () => {
		expect(warGateActive(rs('await_battle_cost'))).toBe(true);
		expect(warGateActive(rs('await_surrender_claim'))).toBe(true);
	});

	it('is false for every other kind, and while the row state is loading', () => {
		for (const kind of ['scene_setting', 'plan_resolving', 'await_delay_reveal', 'await_dice_roll']) {
			expect(warGateActive(rs(kind))).toBe(false);
		}
		expect(warGateActive(null)).toBe(false);
		expect(warGateActive(undefined)).toBe(false);
	});
});

describe('warGatePlans', () => {
	// The bug this guards: the cost of battle falls on rows AFTER the war's own,
	// when the Make War plan is long since 'resolved'. A routing that depended on
	// the plan still resolving (as the plan registry does) shows nothing here.
	it('routes a RESOLVED plan whose war owes a cost — the original blank play area', () => {
		const out = warGatePlans(rs('await_battle_cost'), [war(7, { outstanding_costs: owes })], [plan(7)]);
		expect(out.map((p) => p.id)).toEqual([7]);
	});

	it('routes a surrender claim, which carries no war_id on the row state', () => {
		const claims = [{ id: 1, surrendered_id: 1, claimant_id: 2 }];
		const out = warGatePlans(rs('await_surrender_claim'), [war(7, { open_claims: claims })], [plan(7)]);
		expect(out.map((p) => p.id)).toEqual([7]);
	});

	// The nightly e2e failure: GET /wars once listed a war in both its "active" and
	// "ended, claims open" groups, the client held it twice, and the play area's
	// keyed {#each} over these plans threw each_key_duplicate.
	it('never returns the same plan twice, even if the same war is listed twice', () => {
		const claims = [{ id: 1, surrendered_id: 1, claimant_id: 2 }];
		const wars = [war(7, { open_claims: claims }), war(7, { status: 'ended', open_claims: claims })];
		const out = warGatePlans(rs('await_surrender_claim'), wars, [plan(7)]);
		expect(out.map((p) => p.id)).toEqual([7]);
	});

	// The game waits on one war at a time (RULINGS, Make War): the older war's panel
	// is the open step, and a younger war that also owes sits behind it.
	it('surfaces only the war whose turn it is, not a younger war waiting behind it', () => {
		const wars = [war(7, { outstanding_costs: owes }), war(8, { outstanding_costs: owes, waits_on_older_war: true })];
		const out = warGatePlans(rs('await_battle_cost'), wars, [plan(7), plan(8)]);
		expect(out.map((p) => p.id)).toEqual([7]);
	});

	it('skips a war with nothing outstanding, and an ended war that owes a cost', () => {
		const wars = [war(7), war(8, { status: 'ended', outstanding_costs: owes }), war(9, { outstanding_costs: owes })];
		const out = warGatePlans(rs('await_battle_cost'), wars, [plan(7), plan(8), plan(9)]);
		expect(out.map((p) => p.id)).toEqual([9]);
	});

	// A surrender that empties a side ends the war in the same call that opens
	// its claims (every 1-v-1 war), and the claims keep the row on
	// await_surrender_claim. Skipping ended wars left the claimant a gated row
	// and no form to clear it.
	it('routes an ENDED war that still has an open surrender claim', () => {
		const claims = [{ id: 1, surrendered_id: 1, claimant_id: 2 }];
		const wars = [war(7, { status: 'ended', open_claims: claims }), war(8, { status: 'ended' })];
		const out = warGatePlans(rs('await_surrender_claim'), wars, [plan(7), plan(8)]);
		expect(out.map((p) => p.id)).toEqual([7]);
	});

	it('returns nothing when no war gate is open', () => {
		const wars = [war(7, { outstanding_costs: owes })];
		expect(warGatePlans(rs('scene_setting'), wars, [plan(7)])).toEqual([]);
		expect(warGatePlans(null, wars, [plan(7)])).toEqual([]);
	});

	it('returns nothing while the war list is still loading, rather than a placeholder', () => {
		expect(warGatePlans(rs('await_battle_cost'), [], [plan(7)])).toEqual([]);
	});

	it('drops a war whose origin plan is not in the plan list', () => {
		expect(warGatePlans(rs('await_battle_cost'), [war(7, { outstanding_costs: owes })], [])).toEqual([]);
	});
});

describe('warsDraw', () => {
	const cost = (warID: number): RowState => ({ kind: 'await_battle_cost', war_id: warID }) as RowState;
	const claim = (claimID: number): RowState => ({ kind: 'await_surrender_claim', claim_id: claimID }) as RowState;

	it('a cost of battle is drawn once the war that owes it now is on the page', () => {
		// war(7) has war_id 70.
		expect(warsDraw(cost(70), [war(7, { outstanding_costs: owes })])).toBe(true);
		// Read on the war's own row, or after the last payment: nothing owed, so nothing to draw.
		expect(warsDraw(cost(70), [war(7)])).toBe(false);
		expect(warsDraw(cost(70), [])).toBe(false);
		// Another war's cost, or this one waiting behind an older war, is not what the row state names.
		expect(warsDraw(cost(70), [war(8, { outstanding_costs: owes })])).toBe(false);
		expect(warsDraw(cost(70), [war(7, { outstanding_costs: owes, waits_on_older_war: true })])).toBe(false);
		expect(warsDraw(cost(70), [war(7, { status: 'ended', outstanding_costs: owes })])).toBe(false);
	});

	it('a claim is drawn once the war that holds it is on the page', () => {
		const held = war(7, { status: 'ended', open_claims: [{ id: 8 }] as WarStateResponse['open_claims'] });
		expect(warsDraw(claim(8), [held])).toBe(true);
		expect(warsDraw(claim(9), [held])).toBe(false);
		expect(warsDraw(claim(8), [])).toBe(false);
	});

	it('any other row state asks nothing of the wars', () => {
		for (const kind of ['scene_setting', 'plan_resolving', 'await_delay_reveal', 'post_scene_action']) {
			expect(warsDraw(rs(kind), [])).toBe(true);
		}
	});
});

describe('activeWarPlans', () => {
	it('keeps a war that is under way, resolved or still pending', () => {
		const plans = [plan(7), plan(8, { status: 'pending', row_number: 5 })];
		expect(activeWarPlans(plans, [war(7), war(8)]).map((p) => p.id)).toEqual([7, 8]);
	});

	// "Active Wars (1)" over an empty sheet: listWars only returns ACTIVE wars,
	// so a finished war has no entry — and the old filter, which looked for an
	// entry marked 'ended', could never match it.
	it('drops a finished war, which is simply absent from the active-war list', () => {
		expect(activeWarPlans([plan(7)], [])).toEqual([]);
	});

	// The server also lists an ended war while a surrender claim is open on it,
	// so being in the list no longer means the war is under way.
	it('drops an ended war that is listed only for its open claim', () => {
		const claims = [{ id: 1, surrendered_id: 1, claimant_id: 2 }];
		expect(activeWarPlans([plan(7)], [war(7, { status: 'ended', open_claims: claims })])).toEqual([]);
	});

	it('drops a cancelled declaration and a plan still in its delay reveal', () => {
		const plans = [plan(7, { status: 'cancelled' }), plan(8, { row_number: null })];
		expect(activeWarPlans(plans, [war(7), war(8)])).toEqual([]);
	});

	it('ignores other plan types', () => {
		expect(activeWarPlans([plan(7, { plan_type: 'seek_answers' })], [war(7)])).toEqual([]);
	});
});

describe('peaceVoteLabel', () => {
	const proposal = (awaiting: number[]) =>
		({
			id: 1,
			proposer_id: 1,
			terms: 'Peace.',
			status: 'open',
			votes: [],
			awaiting,
		}) as unknown as WarStateResponse['open_proposal'];
	// A war owing a cost: payer 1 pays first. With `awaiting`, a peace proposal is open.
	const owing = (id: number, payer: number, awaiting?: number[]) =>
		war(id, {
			outstanding_costs: [{ payer_id: payer, opponent_id: 99 }],
			open_proposal: awaiting ? proposal(awaiting) : null,
		});
	const onCost = (warID?: number): RowState => ({ kind: 'await_battle_cost', war_id: warID }) as RowState;

	// A peace vote is the same row state as a payment, so without this the heading
	// told the voter "Your move", "Pay the cost of battle".
	it('says "vote on the peace proposal" while the one war that owes has a proposal open', () => {
		expect(peaceVoteLabel(onCost(70), [owing(7, 1, [2])])).toBe(PEACE_VOTE_LABEL);
		expect(PEACE_VOTE_LABEL).toBe('vote on the peace proposal');
	});

	it('leaves the payment label alone when no proposal is open', () => {
		expect(peaceVoteLabel(onCost(70), [owing(7, 1)])).toBeNull();
	});

	it('does nothing for any other row state, or before the wars have loaded', () => {
		const w = owing(7, 1, [2]);
		expect(peaceVoteLabel(rs('scene_setting'), [w])).toBeNull();
		expect(peaceVoteLabel(null, [w])).toBeNull();
		expect(peaceVoteLabel(onCost(70), [])).toBeNull();
	});

	// Two wars can owe on one row, but only the older one is the open step, so the
	// label is read off it alone, whichever order the wars arrive in.
	it('reads only the war whose turn it is, in whatever order the wars come', () => {
		const a = owing(7, 1, [2, 3]); // older, at a vote
		const b = { ...owing(8, 4), waits_on_older_war: true }; // younger, waiting
		expect(peaceVoteLabel(onCost(), [a, b])).toBe(PEACE_VOTE_LABEL);
		expect(peaceVoteLabel(onCost(), [b, a])).toBe(PEACE_VOTE_LABEL);
		// And the other way about: the older war is at a payment, the younger has a proposal.
		const c = owing(7, 1);
		const d = { ...owing(8, 4, [5]), waits_on_older_war: true };
		expect(peaceVoteLabel(onCost(), [c, d])).toBeNull();
	});

	it('ignores a war that is not blocking the row (nothing owed, or ended)', () => {
		const idle = war(9, { open_proposal: proposal([2]) } as Partial<WarStateResponse>); // no outstanding costs
		expect(peaceVoteLabel(onCost(), [owing(7, 1), idle])).toBeNull();
		const ended = war(9, {
			status: 'ended',
			outstanding_costs: owes,
			open_proposal: proposal([2]),
		} as Partial<WarStateResponse>);
		expect(peaceVoteLabel(onCost(), [owing(7, 1), ended])).toBeNull();
	});
});

// The sheet that is open is stored as a plan id. When its war leaves the list the
// id must be cleared, not just hidden: a later list that holds the same war must
// not bring the sheet back.
describe('keepOpenWar', () => {
	it('keeps the open sheet while its war is live, and shows none when none is open', () => {
		expect(keepOpenWar(7, [7, 8])).toBe(7);
		expect(keepOpenWar(null, [7, 8])).toBeNull();
	});

	it('closes the sheet when its war drops out of the list', () => {
		expect(keepOpenWar(7, [8])).toBeNull();
		expect(keepOpenWar(7, [])).toBeNull();
	});

	it('does not reopen it when the war comes back: the stored id was cleared', () => {
		let open: number | null = 7;
		open = keepOpenWar(open, []); // the war left the list
		open = keepOpenWar(open, [7]); // the next fetch lists the war again
		expect(open).toBeNull();
	});
});

describe('nameWarInTakeover', () => {
	const band = new Set([7, 8]);

	it('is not needed for one war under its own band', () => {
		expect(nameWarInTakeover(7, [7], band)).toBe(false);
	});

	it('is needed for each panel when two wars owe at once', () => {
		expect(nameWarInTakeover(7, [7, 8], band)).toBe(true);
		expect(nameWarInTakeover(8, [7, 8], band)).toBe(true);
	});

	it('is needed for a war with no band: one that has just ended and left a claim', () => {
		expect(nameWarInTakeover(9, [9], band)).toBe(true);
	});
});

describe('warPanelHidden', () => {
	const claims = [{ id: 1, surrendered_id: 1, claimant_id: 2 }];

	it('hides a resolved plan whose war has ended', () => {
		expect(warPanelHidden(plan(7), war(7, { status: 'ended' }))).toBe(true);
	});

	// A surrender that empties a side ends the war in the same call that opens
	// its claims; reverting this exception strands the claimant.
	it('stays up while an ended war still has an open surrender claim', () => {
		expect(warPanelHidden(plan(7), war(7, { status: 'ended', open_claims: claims }))).toBe(false);
	});

	it('stays up for a war under way, an unresolved plan, or a war still loading', () => {
		expect(warPanelHidden(plan(7), war(7))).toBe(false);
		expect(warPanelHidden(plan(7, { status: 'resolving' }), war(7, { status: 'ended' }))).toBe(false);
		expect(warPanelHidden(plan(7), null)).toBe(false);
		expect(warPanelHidden(null, war(7, { status: 'ended' }))).toBe(false);
	});
});

// The pure functions above only protect the play area if the view still calls
// them. MainEventView is too heavy to render without a browser and its war list
// arrives through an async fetch, so this guards the wiring at the source: the
// takeover branch must exist, render the Make War panel, and sit AHEAD of the
// scene branches — the server's precedence puts the war gate above them.
describe('MainEventView war-gate wiring', () => {
	const src = readFileSync(join(__dirname, 'components/phases/MainEventView.svelte'), 'utf8');

	it('renders the Make War panel from a war-gate branch', () => {
		const branch = src.indexOf('{:else if warGateTakeover}');
		expect(branch, 'the {:else if warGateTakeover} branch is gone').toBeGreaterThan(-1);
		const body = src.slice(branch, src.indexOf('{:else if', branch + 10));
		expect(body).toContain('planType="make_war"');
		expect(body).toContain('warGateWarPlans');
	});

	it('puts the war gate ahead of the scene branches', () => {
		const gate = src.indexOf('{:else if warGateTakeover}');
		expect(gate).toBeGreaterThan(-1);
		expect(gate).toBeLessThan(src.indexOf("{:else if activeScene && activeScene.kind === 'turn'}"));
		expect(gate).toBeLessThan(src.indexOf("{:else if rowState?.kind === 'scene_setting'"));
	});

	it('puts a band for each live war above the open step’s heading, and no drawer is left', () => {
		const band = src.indexOf('<WarBands');
		expect(band, 'the war bands are not mounted').toBeGreaterThan(-1);
		expect(band).toBeLessThan(src.indexOf('<StepHeading {heading} />'));
		expect(src).not.toMatch(/warDrawer|RetinueSheet|Active Wars/);
	});

	it('derives the takeover from the shared helpers', () => {
		expect(src).toMatch(/warGateActive\(rowState\)/);
		// From the last list that loaded: a read that fails lands nothing, so there is one list.
		expect(src).toMatch(/warGatePlans\(rowState, wars, plans\)/);
		expect(src).toMatch(/activeWarPlans\(plans, wars\)/);
	});
});

// The panel's war arrives through an onMount fetch, so the server renderer
// can't put it in a given state; guard that it still asks warPanelHidden.
describe('MakeWarPanel hide wiring', () => {
	const src = readFileSync(join(__dirname, 'components/plans/MakeWarPanel.svelte'), 'utf8');

	it('decides shouldHide through warPanelHidden', () => {
		expect(src).toMatch(/shouldHide = \$derived\([^;]*warPanelHidden\(plan, war\)/);
	});
});

describe('dedupeWars', () => {
	it('leaves a list with no repeats alone, in order', () => {
		const wars = [war(8), war(7)];
		expect(dedupeWars(wars).map((w) => w.origin_plan_id)).toEqual([8, 7]);
	});

	it('keeps one entry per war, and the later (fresher) one', () => {
		const out = dedupeWars([war(7, { status: 'active' }), war(8), war(7, { status: 'ended' })]);
		expect(out.map((w) => w.origin_plan_id)).toEqual([7, 8]);
		expect(out[0].status).toBe('ended');
	});
});

describe('warCanExist', () => {
	const withData = (mw: object | null) =>
		plan(1, { resolution_data: JSON.stringify(mw ? { make_war: mw } : {}) } as Partial<Plan>);

	it('is false until the plan carries the war id, so the panel does not ask for a war that is not there', () => {
		expect(warCanExist(withData(null))).toBe(false);
		expect(warCanExist(withData({ enemy_player_ids: [2] }))).toBe(false);
		expect(warCanExist(withData({ war_id: null }))).toBe(false);
		expect(warCanExist(null)).toBe(false);
	});

	it('is true once the war id is on the plan', () => {
		expect(warCanExist(withData({ war_id: 7 }))).toBe(true);
	});
});

describe('warIsLater', () => {
	const claim = (id: number) => ({ id }) as WarStateResponse['open_claims'][number];
	const cost = (id: number) => ({ id }) as WarStateResponse['battle_costs'][number];
	const at = (over: Partial<WarStateResponse>) =>
		war(1, { current_row: 5, status: 'active', battle_costs: [], open_claims: [], ...over });

	it('is the war that has ended, over one still active', () => {
		// A wake to the spoils: the page's list has the claim, the panel's war still has the cost list.
		const page = at({ status: 'ended', open_claims: [claim(8)] });
		const panel = at({ battle_costs: [cost(1)] });
		expect(warIsLater(page, panel)).toBe(true);
		expect(warIsLater(panel, page)).toBe(false);
	});

	it('is the war with more costs paid this row, then the one with fewer claims left', () => {
		expect(warIsLater(at({ battle_costs: [cost(1), cost(2)] }), at({ battle_costs: [cost(1)] }))).toBe(true);
		const ended = { status: 'ended' as const, battle_costs: [cost(1)] };
		expect(
			warIsLater(at({ ...ended, open_claims: [claim(9)] }), at({ ...ended, open_claims: [claim(8), claim(9)] })),
		).toBe(true);
		expect(
			warIsLater(at({ ...ended, open_claims: [claim(8), claim(9)] }), at({ ...ended, open_claims: [claim(9)] })),
		).toBe(false);
	});

	it('can be wrong about claims alone: one that returns at the same cost count looks like an older read', () => {
		// Known, and corrected by the panel's own read after the swap (see the comment on warIsLater): a claim
		// on a player with no assets is hidden, and comes back when they gain one.
		const ended = { status: 'ended' as const, battle_costs: [cost(1)] };
		const earlier = at({ ...ended, open_claims: [claim(8)] });
		const later = at({ ...ended, open_claims: [claim(8), claim(9)] });
		expect(warIsLater(earlier, later), 'the read with fewer claims looks later').toBe(true);
	});

	it('goes by the row first: a new row has no costs yet, and is still the later', () => {
		expect(warIsLater(at({ current_row: 6 }), at({ battle_costs: [cost(1), cost(2)] }))).toBe(true);
		expect(warIsLater(at({ battle_costs: [cost(1)] }), at({ current_row: 6 }))).toBe(false);
	});

	it('cannot tell two reads that agree on all of it (a peace vote, a join), and says no both ways', () => {
		const a = at({ battle_costs: [cost(1)], open_proposal: null });
		const b = at({ battle_costs: [cost(2)], open_proposal: { id: 4 } as WarStateResponse['open_proposal'] });
		expect(warIsLater(a, b)).toBe(false);
		expect(warIsLater(b, a)).toBe(false);
		expect(warIsLater(a, a)).toBe(false);
	});
});

describe('warOnScreen', () => {
	const claim = (id: number) => ({ id }) as WarStateResponse['open_claims'][number];
	const ids = (w: { open_claims: { id: number }[] }) => w.open_claims.map((c) => c.id);

	it('joins the claims the panel holds with those the page’s list holds for the same war', () => {
		// The panel read after the first claimant's take (claim 8 gone); the page's list was read before it.
		const panel = war(2, { open_claims: [claim(9)] });
		const page = war(2, { open_claims: [claim(8), claim(9)] });
		const joined = warOnScreen(panel, [page]);
		expect(joined.war_id).toBe(panel.war_id);
		expect(ids(joined)).toEqual([9, 8]);
	});

	it('takes nothing from another war’s claims, nor from a list that has none', () => {
		const panel = war(2, { open_claims: [claim(9)] });
		expect(ids(warOnScreen(panel, [war(3, { open_claims: [claim(7)] })]))).toEqual([9]);
		expect(ids(warOnScreen(panel, []))).toEqual([9]);
		expect(ids(warOnScreen(panel, undefined))).toEqual([9]);
	});
});

describe('choosesElsewhere', () => {
	const claims = (...by: number[]) =>
		by.map((claimant_id, i) => ({ id: i + 1, claimant_id })) as WarStateResponse['open_claims'];
	const leaving = war(2, { open_claims: claims(10) });
	const staying = war(3, { open_claims: claims(20) });

	it('is true for someone whose only spoils are in a war that stays', () => {
		expect(choosesElsewhere([leaving], [leaving, staying], 20)).toBe(true);
		expect(choosesElsewhere([leaving], [staying], 20)).toBe(true);
	});

	it('is false for a claimant of the war that leaves, even with spoils in another too', () => {
		expect(choosesElsewhere([leaving], [staying], 10)).toBe(false);
		expect(choosesElsewhere([leaving], [war(3, { open_claims: claims(10) })], 10)).toBe(false);
	});

	it('is false for someone with no spoils to take', () => {
		expect(choosesElsewhere([leaving], [staying], 30)).toBe(false);
		expect(choosesElsewhere([leaving], [leaving], 20)).toBe(false);
		expect(choosesElsewhere([leaving], [staying], null)).toBe(false);
	});
});
