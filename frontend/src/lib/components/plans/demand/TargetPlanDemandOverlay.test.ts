import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import { namesUnwrapped, text } from '#lib/testing/html.js';
import TargetPlanDemandOverlay from './TargetPlanDemandOverlay.svelte';
import { ACTIVE_ROLL_KEY } from './activeRollContext';

// The overlay's forms must show only where the server's routes would act on
// them: not to the plan's own preparer (no hand-off), and not once the target's
// roll has landed (/demand-retarget and /demand-leverage answer 409).

const ALICE = 1; // the target plan's preparer
const BOB = 2; // the demander
const players = [
	{ id: ALICE, display_name: 'alice' },
	{ id: BOB, display_name: 'bob' },
] as never;

const KEEP = 'Keep the current target';
const LEVERAGE = 'Leverage none';

function overlay(o: {
	viewer: number;
	/** Draw it as a watcher's copy of `viewer`'s screen. */
	copy?: boolean;
	targetType?: string;
	status?: string;
	rolled?: boolean;
	keepOrChange?: number;
	leverage?: number;
	retargetFinalized?: boolean;
	noRoll?: boolean;
	otherPlanRoll?: boolean;
	resolution?: string;
}): string {
	const target = {
		id: 10,
		plan_type: o.targetType ?? 'spread_rumors',
		status: o.status ?? 'resolving',
		preparer_id: ALICE,
		target_player_id: BOB,
		target_asset_id: null,
		resolution_data: JSON.stringify({
			...(o.resolution ? JSON.parse(o.resolution) : {}),
			demand_retarget_finalized: o.retargetFinalized ?? false,
		}),
	};
	const demand = {
		id: 11,
		plan_type: 'make_demands',
		status: 'resolved',
		result: 'make',
		preparer_id: BOB,
		targeted_plan_id: 10,
		resolution_data: JSON.stringify({
			make_demands: {
				draft_choices: [
					{ option: 'control_leverage', player_id: o.leverage ?? BOB },
					{ option: 'keep_or_change_target', player_id: o.keepOrChange ?? BOB },
					{ option: 'keep_assets', player_id: BOB },
					{ option: 'perform_steps', player_id: BOB },
				],
			},
		}),
	};
	// By default the target has an open roll; noRoll / otherPlanRoll vary that.
	const roll = o.noRoll
		? null
		: o.otherPlanRoll
			? { id: 6, plan_id: 99, outcome: null }
			: { id: 5, plan_id: 10, outcome: o.rolled ? 'make' : null, result: o.rolled ? 4 : null };
	return render(TargetPlanDemandOverlay, {
		props: {
			plan: target as never,
			plans: [target, demand] as never,
			players,
			assets: [],
			currentPlayerID: o.viewer,
			onPlansChanged: () => {},
		},
		context: new Map<symbol, () => unknown>([...screenContext(o.viewer, o.copy), [ACTIVE_ROLL_KEY, () => roll]]),
	}).body;
}

describe('TargetPlanDemandOverlay forms', () => {
	it('shows the demander both forms while the roll is open', () => {
		const body = overlay({ viewer: BOB });
		expect(body).toContain(KEEP);
		expect(body).toContain(LEVERAGE);
	});

	it('shows a bystander neither form', () => {
		const body = overlay({ viewer: 3 });
		expect(body).not.toContain(KEEP);
		expect(body).not.toContain(LEVERAGE);
	});

	it('gives the preparer who won retarget the form, without a roll held for them', () => {
		const body = overlay({ viewer: ALICE, keepOrChange: ALICE, leverage: ALICE });
		expect(body).toContain('Re-aim this plan');
		expect(text(body)).not.toContain('the roll waits on you');
		expect(body).not.toContain(LEVERAGE);
	});

	it('shows no leverage form before the plan has a roll', () => {
		const body = overlay({ viewer: BOB, noRoll: true });
		expect(body).toContain(KEEP);
		expect(body).not.toContain(LEVERAGE);
	});

	it('ignores an active roll that belongs to another plan', () => {
		const body = overlay({ viewer: BOB, otherPlanRoll: true });
		expect(body).not.toContain(LEVERAGE);
		expect(body).toContain(KEEP);
	});

	it('replaces the leverage picker with a note once the decision is in (book p.67)', () => {
		const body = overlay({ viewer: BOB, resolution: '{"demand_leverage_finalized":true}' });
		expect(text(body)).toContain('Your leverage decision is in — the roll is no longer held for you.');
		expect(body).not.toContain(LEVERAGE);
		expect(body).not.toContain('Pick any number of assets');
		expect(body).not.toContain('Submitting settles your leverage');
	});

	it('names the winner in a watcher’s copy of their screen, for both forms (design principle 10)', () => {
		const settled = overlay({ viewer: BOB, copy: true, resolution: '{"demand_leverage_finalized":true}' });
		expect(text(namesUnwrapped(settled))).toContain(
			"bob's leverage decision is in — the roll is no longer held for bob.",
		);
		const aimed = overlay({ viewer: BOB, copy: true, retargetFinalized: true });
		expect(text(namesUnwrapped(aimed))).toContain(
			'bob has settled where this plan is aimed — the roll is no longer held for bob.',
		);
		const open = text(namesUnwrapped(overlay({ viewer: BOB, copy: true })));
		expect(open).toContain("as much bob's call");
		expect(open).toContain('so the roll waits on bob');
		expect(open).not.toContain('waits on you');
	});

	it('drops both forms once the dice have landed', () => {
		const body = overlay({ viewer: BOB, rolled: true, retargetFinalized: true });
		expect(body).not.toContain(KEEP);
		expect(body).not.toContain('Re-aim this plan');
		expect(body).not.toContain(LEVERAGE);
		expect(body).not.toContain('adjust it until');
	});

	it('keeps the retarget form for a plan that has not resolved, before any roll exists', () => {
		const body = overlay({ viewer: BOB, status: 'pending' });
		expect(body).toContain(KEEP);
	});

	it('says the retarget stays open until the dice land on a rolling plan', () => {
		const body = overlay({ viewer: BOB, retargetFinalized: true });
		expect(body).toContain('until the dice land');
		expect(body).not.toContain('until the plan resolves');
	});

	it('closes the form on a duel or liaison once the winner has settled the aim', () => {
		for (const t of ['clandestinely_liaise', 'propose_duel']) {
			const body = overlay({ viewer: BOB, targetType: t, retargetFinalized: true });
			expect(body).not.toContain(KEEP);
			expect(body).not.toContain('Re-aim this plan');
		}
	});

	it('holds a duel or liaison before its first step, not a roll', () => {
		for (const t of ['clandestinely_liaise', 'propose_duel']) {
			const winner = overlay({ viewer: BOB, targetType: t, noRoll: true });
			expect(winner).toContain(KEEP);
			expect(text(winner)).toContain('the plan waits on you before its first step');
			expect(winner).not.toContain('the roll waits');
		}
	});

	it('closes a duel to a preparer winner once the first step has begun', () => {
		const started = JSON.stringify({ duel: { phase: 'staking' } });
		const body = overlay({
			viewer: ALICE,
			keepOrChange: ALICE,
			targetType: 'propose_duel',
			noRoll: true,
			resolution: started,
		});
		expect(body).not.toContain('Re-aim this plan');
		const early = overlay({ viewer: ALICE, keepOrChange: ALICE, targetType: 'propose_duel', noRoll: true });
		expect(early).toContain('Re-aim this plan');
	});

	it('keeps the form open on a duel or liaison that has not started resolving (no phase yet)', () => {
		for (const t of ['clandestinely_liaise', 'propose_duel']) {
			const body = overlay({
				viewer: BOB,
				targetType: t,
				status: 'pending',
				noRoll: true,
				resolution: JSON.stringify({ duel: { phase: '' }, liaise: { phase: '' } }),
			});
			expect(body).toContain(KEEP);
		}
	});

	it('closes it for no one waiting once the duel is under way', () => {
		const body = overlay({
			viewer: 3,
			targetType: 'propose_duel',
			noRoll: true,
			resolution: JSON.stringify({ duel: { phase: 'bouts' } }),
		});
		expect(body).not.toContain('the plan waits until they say');
	});

	it('is a dud on every other plan: no form, no roll-hold copy', () => {
		for (const t of ['spread_propaganda', 'seek_answers', 'make_introductions', 'chronicle_histories']) {
			const body = overlay({ viewer: BOB, targetType: t });
			expect(body).not.toContain(KEEP);
			expect(body).not.toContain('the roll waits');
		}
	});
});

// The demand's words are one finished line (DemandLine, tested beside it); no step carries them.
describe('TargetPlanDemandOverlay carries no demand prose', () => {
	it.each(['spread_rumors', 'seek_answers', 'chronicle_histories', 'propose_duel'])('on %s', (t) => {
		for (const viewer of [ALICE, BOB, 3]) {
			const body = plain(overlay({ viewer, targetType: t, noRoll: t === 'propose_duel' }));
			expect(body).not.toContain('Demand from');
			expect(body).not.toContain('go to bob instead');
			expect(body).not.toContain('had no effect here');
			expect(body).not.toContain('waits until they say');
		}
	});
});

// A liaison is a meeting between two specific peers, so re-aiming it also names the
// new partner's peer; a partner with no peer left can't be picked, and says why.
// Names are their own spans (<PlayerName>), so read the words with the tags gone.
const plain = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');

describe('TargetPlanDemandOverlay liaison re-aim', () => {
	const CAROL = 3;
	const DAN = 4;
	const four = [
		{ id: ALICE, display_name: 'alice' },
		{ id: BOB, display_name: 'bob' },
		{ id: CAROL, display_name: 'carol' },
		{ id: DAN, display_name: 'dan' },
	] as never;
	const peer = (id: number, owner: number, name: string, destroyed = false) => ({
		id,
		owner_id: owner,
		name,
		asset_type: 'peer',
		is_destroyed: destroyed,
		marginalia: [],
	});

	function liaison(assets: unknown[], viewer = BOB, status = 'resolving'): string {
		const target = {
			id: 10,
			plan_type: 'clandestinely_liaise',
			status,
			preparer_id: ALICE,
			target_player_id: CAROL,
			target_asset_id: null,
			resolution_data: JSON.stringify({
				liaise: { phase: 'together_at_last', partner_id: CAROL, partner_peer_id: 21, preparer_peer_id: 20 },
			}),
		};
		const demand = {
			id: 11,
			plan_type: 'make_demands',
			status: 'resolved',
			result: 'make',
			preparer_id: BOB,
			targeted_plan_id: 10,
			resolution_data: JSON.stringify({
				make_demands: {
					draft_choices: [
						{ option: 'control_leverage', player_id: BOB },
						{ option: 'keep_or_change_target', player_id: BOB },
						{ option: 'keep_assets', player_id: BOB },
						{ option: 'perform_steps', player_id: BOB },
					],
				},
			}),
		};
		return render(TargetPlanDemandOverlay, {
			props: {
				plan: target as never,
				plans: [target, demand] as never,
				players: four,
				assets: assets as never,
				currentPlayerID: viewer,
				onPlansChanged: () => {},
			},
			context: new Map<symbol, () => unknown>([...screenContext(viewer), [ACTIVE_ROLL_KEY, () => null]]),
		}).body;
	}

	it('asks for the partner and their peer, not a target asset', () => {
		const body = liaison([
			peer(20, ALICE, 'Alice Friend'),
			peer(21, CAROL, 'Carol Confidant'),
			peer(22, BOB, 'Bob Friend'),
		]);
		// (The peer picker itself appears once a partner is chosen, which SSR can't do.)
		expect(body).toContain('Who they meet');
		expect(body).not.toContain('Target asset');
	});

	it('shows a partner with no live peer as unavailable, with the reason', () => {
		const body = liaison([
			peer(20, ALICE, 'Alice Friend'),
			peer(21, CAROL, 'Carol Confidant'),
			peer(31, DAN, 'Dan Lost', true),
		]);
		expect(plain(body)).toContain('dan is unavailable');
		expect(body).not.toContain('carol is unavailable');
	});

	it('never offers the preparer as the partner', () => {
		const body = liaison([peer(20, ALICE, 'Alice Friend'), peer(21, CAROL, 'Carol Confidant')]);
		expect(body).not.toMatch(/<span class="name">alice<\/span>/);
	});

	it("says why it can only be kept: pending, or the preparer's own meeting peer is gone", () => {
		const live = [peer(20, ALICE, 'Alice Friend'), peer(21, CAROL, 'Carol Confidant')];
		expect(liaison(live)).not.toContain('can only be kept');
		expect(liaison(live, BOB, 'pending')).toContain('once it is resolving');
		expect(plain(liaison([peer(20, ALICE, 'Alice Friend', true), peer(21, CAROL, 'Carol Confidant')]))).toContain(
			"alice's own meeting peer is gone",
		);
	});
});

// The perform-steps line names the stand-in in the second person for the Make Demands winner
// and by name for everyone else, and the sentence after it is the one buffets.ts gives the option
// picker (`performStepsWording`). The names in the sentence are PlayerNames, so the markup is pinned.
// The fixture is four seated players: alice prepares the duel's target plan, bob is the Make
// Demands winner, carol is the duel's target (not the winner), dan is a bystander.
