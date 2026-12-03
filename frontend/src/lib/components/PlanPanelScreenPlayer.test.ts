import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PlanPanel from './PlanPanel.svelte';
import { screenPlayerOf } from '$lib/screenPlayerContext';
import { stepHeading } from '$lib/stepHeading';
import { mainEventWaitingOn } from '$lib/waitingOn';
import type { Asset, Player, Plan } from '$lib/api';

/*
 * Whose cards are "the screen player's own" for the at-risk red (round 16: one screen for
 * every player). A watcher's copy of a resolving plan is drawn AS the copied player, so the
 * copied player's cards are their own. In preparation and the Refresh row there is no copy:
 * a watcher's screen is a read-only mirror of the FOCUS player's form, so the focus player's
 * cards are the own ones, whoever the watcher is.
 *
 * What a server render can reach: PlanPanel's resolving branch (the copy). Its preparation
 * block and Refresh row sit behind the client-loaded eligibility, so they are not drawn on the
 * server: those are pinned by the rule (screenPlayerOf) and the source below, and by the browser
 * check that ships with the PR.
 */

// The panel a resolving plan draws is stood in for by a probe that draws a real CardPicker.
vi.mock('./plans/LazyPlanPanel.svelte', async () => ({
	default: (await import('./ScreenPickerProbe.svelte')).default,
}));

beforeAll(() => { vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }); });
afterAll(() => { vi.unstubAllGlobals(); });

const ALICE = 1; // the preparer and the first waiting player, whose copy the watcher sees
const BOB = 2; // the watcher

const players = [
	{ id: ALICE, display_name: 'alice', seat_order: 1, token_color: null },
	{ id: BOB, display_name: 'bob', seat_order: 2, token_color: null },
] as unknown as Player[];

/** One intact note and a free slot: one break could destroy it (isNeedlesslyAtRisk). */
function atRisk(id: number, owner_id: number, name: string): Asset {
	return {
		id, game_id: 1, owner_id, creator_id: owner_id, asset_type: 'peer', name,
		is_main_character: false, is_leveraged: false, is_destroyed: false,
		created_at: '', destroyed_at: null, linked_card_suit: null, linked_card_value: null,
		marginalia: [{ id: id * 10, asset_id: id, position: 1, text: 'a note', is_torn: false, torn_at: null, torn_by_id: null, title: null }],
		secret_count: 0,
	} as unknown as Asset;
}

const resolving = {
	id: 2, game_id: 1, plan_type: 'propose_duel', status: 'resolving', preparer_id: ALICE,
	target_player_id: BOB, row_number: 5, resolution_data: JSON.stringify({ duel: { phase: 'setup', duel_type: 'arms' } }),
} as unknown as Plan;

/** The heading a watcher (bob) gets while alice's step is open: the copy of alice's screen. */
const copyOfAlice = stepHeading(
	{ ...mainEventWaitingOn({ rowState: { kind: 'plan_resolving', plan_id: 2, acting_player_ids: [ALICE] } as never, activeRoll: null, maxRefresh: 0 }), stepLabel: 'pick options' },
	BOB,
	players,
);

/** PlanPanel as a watcher sees a resolving plan: bob's own viewer id, alice's copy. */
function watcherCopyOf(alicesAsset: Asset, bobsAsset: Asset): string {
	return render(PlanPanel, {
		props: {
			gameID: 1, currentRow: 5, endingMode: null, plans: [resolving], planTokens: [],
			assets: [alicesAsset, bobsAsset], players, rankings: [],
			currentPlayerID: BOB, isFocusPlayer: false, focusPlayerID: ALICE,
			rollActive: false, rollOutcome: null, activeRoll: null, roll: null, rollOpen: false,
			heading: copyOfAlice, onRollCreated: () => {}, onPlansChanged: () => {}, onPlanPrepared: () => {},
		} as never,
	}).body;
}

/** The card's block in the rendered HTML, by its name. */
function cardNamed(html: string, name: string): string {
	const block = html.split('<div class="card').find(b => b.includes(`>${name}</span>`));
	if (block === undefined) throw new Error(`no card named ${name} in the render`);
	return block;
}

describe('the screen player', () => {
	it('is the copied player while a plan resolves: a copy shows its own cards', () => {
		expect(screenPlayerOf(true, { currentPlayerID: ALICE, focusPlayerID: ALICE })).toBe(ALICE);
	});

	it('is the focus player in preparation and the Refresh row, whoever the watcher is', () => {
		expect(screenPlayerOf(false, { currentPlayerID: BOB, focusPlayerID: ALICE })).toBe(ALICE);
	});

	it('is the viewer for the focus player’s own screen (the two are the same)', () => {
		expect(screenPlayerOf(false, { currentPlayerID: ALICE, focusPlayerID: ALICE })).toBe(ALICE);
	});
});

describe('PlanPanel draws a watcher’s copy of a resolving plan', () => {
	it('draws the red on the copied player’s own at-risk card, and not on the watcher’s', () => {
		const html = watcherCopyOf(atRisk(1, ALICE, 'Alice Hall'), atRisk(2, BOB, 'Bob Mill'));
		expect(cardNamed(html, 'Alice Hall')).toMatch(/\bat-risk\b/);
		expect(cardNamed(html, 'Bob Mill')).not.toMatch(/\bat-risk\b/);
	});
});

describe('the providers and the viewer passes are wired (source pins)', () => {
	const src = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
	// Each card picker and card caller passes its screen player. Counted, so a dropped pass
	// fails here: a missing viewer silently loses the red rather than showing it wrongly.
	const passes: Record<string, number> = {
		'DiceRollPanel.svelte': 1,
		'RetinueView.svelte': 1,
		'SceneDetailsPanel.svelte': 3,
		'SceneSetupForm.svelte': 3,
		'phases/ShakeUpView.svelte': 3,
		'MainCharacterChoicePanel.svelte': 1,
	};
	for (const [file, n] of Object.entries(passes)) {
		it(`${file} passes its viewer to ${n} card${n === 1 ? '' : 's'}`, () => {
			const count = (src(file).match(/viewerID=\{/g) ?? []).length;
			expect(count).toBe(n);
		});
	}

	it('PlanPanel publishes the screen player by the resolving rule', () => {
		expect(src('PlanPanel.svelte')).toContain('provideScreenPlayer(() => screenPlayerOf(resolvingPlan != null, ctx))');
	});

	it('LazyPlanPanel publishes it too, answering the focus player in preparation', () => {
		expect(src('plans/LazyPlanPanel.svelte')).toContain("provideScreenPlayer(() => screenPlayerOf(mode !== 'prep', ctx))");
	});
});
