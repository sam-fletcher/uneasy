import { describe, expect, it } from 'vitest';
import { screenOf } from './standInFixture';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import ClandestinelyLiaisePanel from './ClandestinelyLiaisePanel.svelte';
import ChronicleHistoriesPanel from './ChronicleHistoriesPanel.svelte';
import type { Component } from 'svelte';
import type { PlanContext, PlanPanelProps } from './types';
import { copyContext } from '#lib/plans/copyContext.js';

// Round 16: "done sees the first remaining player's copy with their own part settled". A player who has
// finished a step the game still waits on others for sees the next waitee's screen as a copy, and their
// own pick, from `main`, must still be there: drawn from the VIEWER, beside the copy, in normal colours.

const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const A = 1,
	B = 2,
	C = 3;
const PLAYERS = [
	{ id: A, display_name: 'ravi' },
	{ id: B, display_name: 'sol' },
	{ id: C, display_name: 'mei' },
];
const asset = (id: number, name: string, owner_id: number) => ({
	id,
	name,
	owner_id,
	asset_type: 'resource',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [] as unknown[],
});
function ctxFor(plan: object, viewer: number, extra: Partial<PlanContext> = {}): PlanContext {
	return {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan] as never,
		assets: [asset(10, 'A', A), asset(20, 'B', B), asset(30, 'C', C)] as never,
		players: PLAYERS as never,
		rankings: [
			{ id: 1, game_id: 1, category: 'power', player_id: A, rank: 1 },
			{ id: 2, game_id: 1, category: 'power', player_id: B, rank: 2 },
			{ id: 3, game_id: 1, category: 'power', player_id: C, rank: 3 },
		] as never,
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
const draw = (C_: Component<PlanPanelProps>, ctx: PlanContext, plan: object) =>
	render(C_, { context: screenOf(ctx.currentPlayerID, ctx.copy), props: { ctx, plan: plan as never, mode: 'resolve' } })
		.body;

describe("a finished player's own settled part, beside the copy", () => {
	it("Decree: a joiner who declined is told so, while the copy is the next joiner's screen", () => {
		const plan = {
			id: 9,
			plan_type: 'propose_decree',
			status: 'resolving',
			preparer_id: A,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				propose_decree: {
					signatory_id: A,
					signatory_player_ids: [A],
					declined_player_ids: [B],
					debate_started: true,
					law_text: 'L',
				},
			}),
		};
		const html = draw(ProposeDecreePanel, copyContext(ctxFor(plan, B), C), plan);
		expect(textOf(html)).toContain('You declined to join the council.');
		expect(textOf(html)).toContain('Join the council'); // the copy: mei's picker
		expect(html).toContain('data-watching="off"');
		// Someone else's decline is not the viewer's own: mei, not declined, is told nothing.
		expect(textOf(draw(ProposeDecreePanel, copyContext(ctxFor(plan, A), C), plan))).not.toContain('You declined');
	});

	it("Liaise: a seat that kept its secret still reads that, in a copy of the other seat's screen", () => {
		const plan = {
			id: 9,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: A,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				liaise: { phase: 'secrets_we_keep', partner_id: B, kept_secrets: [{ player_id: A, asset_id: 10 }] },
			}),
		};
		const html = draw(ClandestinelyLiaisePanel, copyContext(ctxFor(plan, A), B), plan);
		expect(textOf(html)).toContain("You've committed a secret.");
		expect(textOf(html)).toContain('The meeting'); // the copy: sol's box
		const other = draw(ClandestinelyLiaisePanel, copyContext(ctxFor(plan, C), B), plan);
		expect(textOf(other)).not.toContain("You've committed");
	});

	it('Liaise: a pick made in Things We Share', () => {
		const plan = {
			id: 9,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: A,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				liaise: { phase: 'things_we_share', partner_id: B, share_submitter_ids: [A] },
			}),
		};
		const html = draw(ClandestinelyLiaisePanel, copyContext(ctxFor(plan, A), B), plan);
		expect(textOf(html)).toContain("You've submitted your pick.");
	});

	it("Chronicle: a mar pick already made, while the copy is another chooser's", () => {
		const plan = {
			id: 9,
			plan_type: 'chronicle_histories',
			status: 'resolving',
			preparer_id: A,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				chronicle_histories: { invoke_phase_closed: true, mar_required_choices: 3 },
				make_mar_choices: [{ option: 'invoke_another', player_id: B }],
				choice_submitted: true,
			}),
		};
		const html = draw(
			ChronicleHistoriesPanel,
			copyContext(
				ctxFor(plan, B, {
					rollOutcome: 'mar',
					activeRoll: { id: 4, plan_id: 9, status: 'resolved', result: 1, difficulty: 3 } as never,
				}),
				C,
			),
			plan,
		);
		expect(textOf(html)).toContain('Your choice has been submitted.');
		expect(html).toContain('own-settled');
	});

	// The duel's stake is the viewer's own and travels to its owner only; SSR has no duel fetch, so the
	// wiring is pinned in the source: the line reads the viewer's stakes, from the viewer's own payload.
	it("the duel's own blind stake is drawn from the viewer's stakes in a copy", () => {
		const src = readFileSync(join(__dirname, 'ProposeDuelPanel.svelte'), 'utf8');
		expect(src).toContain('ctx.copy ? stakes.filter((s) => s.player_id === viewerOf(ctx)) : []');
		expect(src).toContain("<OwnSettled>You've staked");
	});
});
