import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import TargetPlanDemandOverlay from './TargetPlanDemandOverlay.svelte';
import { ACTIVE_ROLL_KEY } from './activeRollContext';
import { text as htmlText } from '#lib/testing/html.js';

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
		context: new Map([[ACTIVE_ROLL_KEY, () => roll]]),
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
		expect(body).not.toContain('the roll waits on you');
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

	it('stops saying the roll waits once the winner has settled', () => {
		const body = overlay({ viewer: 3, retargetFinalized: true });
		expect(body).not.toContain('the roll waits until they say');
		expect(overlay({ viewer: 3 })).toContain('the roll waits until they say');
	});

	it('replaces the leverage picker with a note once the decision is in (book p.67)', () => {
		const body = overlay({ viewer: BOB, resolution: '{"demand_leverage_finalized":true}' });
		expect(body).toContain('Your leverage decision is in');
		expect(body).not.toContain(LEVERAGE);
		expect(body).not.toContain('Pick any number of assets');
		expect(body).not.toContain('Submitting settles your leverage');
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
			expect(winner).toContain('the plan waits on you before its first step');
			expect(winner).not.toContain('the roll waits');
			expect(overlay({ viewer: 3, targetType: t, noRoll: true })).toContain('the plan waits until they say');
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
			expect(body).toContain('had no effect here');
		}
	});
});

describe('TargetPlanDemandOverlay keep_assets banner', () => {
	it('promises spoils from a plan that awards assets', () => {
		expect(
			overlay({ viewer: 3 })
				.replace(/<!--[\s\S]*?-->/g, '')
				.replace(/<[^>]+>/g, '')
				.replace(/\s+/g, ' '),
		).toContain('go to bob instead');
	});

	it.each(['seek_answers', 'chronicle_histories'])('does not on %s, which awards none', (t) => {
		const body = overlay({ viewer: 3, targetType: t });
		expect(body).toContain('Demand from');
		expect(body).not.toContain('go to bob instead');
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
			context: new Map([[ACTIVE_ROLL_KEY, () => null]]),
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
describe('TargetPlanDemandOverlay perform-steps banner', () => {
	const text = (html: string) => htmlText(html, { tags: '', trim: false });
	const CAROL = 3;
	const DAN = 4;
	const four = [
		{ id: ALICE, display_name: 'alice' },
		{ id: BOB, display_name: 'bob' },
		{ id: CAROL, display_name: 'carol' },
		{ id: DAN, display_name: 'dan' },
	] as never;

	/** A PlayerName's markup for `name`: the span the component emits, with SSR's hydration comments inside it. */
	const PN = (name: string) => `<span class="player-name"[^>]*>(?:<!--[^>]*-->)*${name}(?:<!--[^>]*-->)*</span>`;
	/** The preparer's name in the duel sentence ("in <alice>’s place, once the duel’s roll…"), through PlayerName. */
	const placePinned = (html: string) =>
		expect(html).toMatch(new RegExp(`${PN('alice')}(?:<!--[^>]*-->)*’s place, once the duel’s roll`));
	/** The Make Demands winner as the subject in the third person ("<bob> will choose…"), through PlayerName. */
	const subjectPinned = (html: string) => expect(html).toMatch(new RegExp(`${PN('bob')}(?:<!--[^>]*-->)* will `));

	function banner(viewer: number, targetType: string): string {
		const target = {
			id: 10,
			plan_type: targetType,
			status: 'resolving',
			preparer_id: ALICE,
			target_player_id: CAROL,
			target_asset_id: null,
			resolution_data: '{}',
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
						{ option: 'keep_or_change_target', player_id: ALICE },
						{ option: 'keep_assets', player_id: ALICE },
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
				assets: [],
				currentPlayerID: viewer,
				onPlansChanged: () => {},
			},
			context: new Map([[ACTIVE_ROLL_KEY, () => null]]),
		}).body;
	}

	const DUEL_BY_BOB =
		'bob will choose which staked assets a make takes, in alice’s place, once the duel’s roll has landed. ' +
		'alice still stakes and plays the bouts. A mar’s choice stays with the plan’s own target.';

	it('tells the Make Demands winner of a duel what they choose, in the second person', () => {
		const html = banner(BOB, 'propose_duel');
		expect(text(html)).toContain(
			'You will choose which staked assets a make takes, in alice’s place, once the duel’s roll has landed. ' +
				'alice still stakes and plays the bouts. A mar’s choice stays with the plan’s own target.',
		);
		placePinned(html);
		expect(text(html)).not.toContain('bob will choose');
	});

	it('tells the preparer the same, in the third person, and never "you"', () => {
		const html = banner(ALICE, 'propose_duel');
		expect(text(html)).toContain(DUEL_BY_BOB);
		expect(text(html)).not.toContain('You will');
		subjectPinned(html);
		placePinned(html);
	});

	it("tells the duel's target the same, in the third person, with both names through PlayerName", () => {
		const html = banner(CAROL, 'propose_duel');
		expect(text(html)).toContain(DUEL_BY_BOB);
		subjectPinned(html);
		placePinned(html);
	});

	it('tells a seated bystander the same, in the third person', () => {
		const html = banner(DAN, 'propose_duel');
		expect(text(html)).toContain(DUEL_BY_BOB);
		expect(text(html)).not.toContain('You will');
		subjectPinned(html);
		placePinned(html);
	});

	it('gives another plan type its generic line, to the Make Demands winner and to a bystander', () => {
		expect(text(banner(BOB, 'spread_propaganda'))).toContain(
			'You will pick the make or mar options for alice once alice has rolled.',
		);
		expect(text(banner(DAN, 'spread_propaganda'))).toContain(
			'bob will pick the make or mar options for alice once alice has rolled.',
		);
	});

	it('never says "winner" or "make/mar choices" in the banner', () => {
		for (const t of ['propose_duel', 'spread_propaganda']) {
			for (const viewer of [ALICE, BOB, CAROL, DAN]) {
				const body = text(banner(viewer, t));
				expect(body).not.toMatch(/\bwinner\b/i);
				expect(body).not.toContain('make/mar choices');
			}
		}
	});
});
