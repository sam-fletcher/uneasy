import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DraftPicker from './DraftPicker.svelte';
import { demandScene } from './shared';
import type { PlanContext } from '../types';
import { copyContext } from '#lib/plans/copyContext.js';
import { namesUnwrapped } from '#lib/testing/html.js';
import { screenOf } from '../standInFixture';

// The draft's list keeps all four options. A taken one stays where it is, greyed and disabled,
// with its description and a "Taken by <name>" line (the other player's shape; plain "you" on the
// screen of the player who took it, and their name in a watcher's copy). The picker is bea (the target's preparer, power rank 1) or ada
// (the demander, power rank 4): bea picks first, then ada, alternating.
//
// The target is Spread Rumors by default, where all four options do something. Seek Answers is
// the target where keep assets and keep or change target are inert, for the "pick whichever" cases.

const ADA = 1; // demands
const BEA = 2; // prepared the target plan
const CYR = 3; // bystander

const TITLES = ['Control leverage', 'Keep or change target', 'Keep assets', 'Perform steps'];

const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<span class="player-name[^>]*>([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

type Pick = { option: string; player_id: number };

function draftBody(opts: { seat: number; draft: Pick[]; copyOf?: number | null; targetType?: string }): string {
	const target = {
		id: 20,
		plan_type: opts.targetType ?? 'spread_rumors',
		status: 'pending',
		preparer_id: BEA,
		row_number: 5,
		resolution_data: null,
	};
	const demand = {
		id: 21,
		plan_type: 'make_demands',
		status: 'resolving',
		preparer_id: ADA,
		targeted_plan_id: 20,
		row_number: 5,
		preparation_notes: 'That plan is mine to direct.',
		resolution_data: JSON.stringify({ make_demands: { draft_choices: opts.draft, counter_demand_placed: false } }),
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [target, demand] as never,
		assets: [] as never,
		players: [
			{ id: ADA, display_name: 'ada' },
			{ id: BEA, display_name: 'bea' },
			{ id: CYR, display_name: 'cyr' },
		] as never,
		rankings: [
			{ id: 1, game_id: 1, category: 'power', player_id: BEA, rank: 1 },
			{ id: 2, game_id: 1, category: 'power', player_id: ADA, rank: 4 },
		] as never,
		currentPlayerID: opts.seat,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: 'make',
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	const shown = copyContext(ctx, opts.copyOf ?? null);
	const plan = demand as never;
	return render(DraftPicker, {
		context: screenOf(shown.currentPlayerID, shown.copy),
		props: { ctx: shown, plan, scene: demandScene(shown, plan) },
	}).body;
}

/** Each option card, in the order the picker draws them. */
function cardsOf(html: string) {
	return [...html.matchAll(/<button\b[^>]*\bclass="[^"]*option-card[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => {
		const tag = m[0].slice(0, m[0].indexOf('>') + 1);
		return {
			tag,
			text: textOf(m[1]),
			disabled: /\sdisabled(?=[\s>=])/.test(tag),
			theirs: /class="[^"]*\btheirs\b/.test(tag),
			descs: (m[1].match(/class="option-desc"/g) ?? []).length,
		};
	});
}

const TWO_PICKS: Pick[] = [
	{ option: 'perform_steps', player_id: BEA },
	{ option: 'control_leverage', player_id: ADA },
];

describe('Make Demands draft picker: the taken cards', () => {
	it("keeps all four cards at 2 of 4, in the draft's order, the taken two greyed and disabled", () => {
		const cards = cardsOf(draftBody({ seat: BEA, draft: TWO_PICKS }));
		expect(cards).toHaveLength(4);
		expect(cards.map((c, i) => c.text.startsWith(TITLES[i]))).toEqual([true, true, true, true]);
		expect(cards.map((c) => c.disabled)).toEqual([true, false, false, true]);
		expect(cards.map((c) => c.theirs)).toEqual([true, false, false, true]);
	});

	it("draws each taken card's description, as the available cards do", () => {
		const cards = cardsOf(draftBody({ seat: BEA, draft: TWO_PICKS }));
		// A taken card has its effect line and its "Taken by" line; a live one has its effect line only.
		expect(cards.map((c) => c.descs)).toEqual([2, 1, 1, 2]);
	});

	it('says who took each taken option, by name, and "you" for the screen\'s own pick', () => {
		const cards = cardsOf(draftBody({ seat: BEA, draft: TWO_PICKS }));
		expect(cards[0].text).toContain('Taken by ada');
		expect(cards[3].text).toContain('Taken by you');
		expect(cards[1].text).not.toContain('Taken by');
	});

	it('names the other player on the Taken by line with their shape', () => {
		expect(draftBody({ seat: BEA, draft: TWO_PICKS })).toMatch(/class="player-name labelled[^"]*"/);
	});

	it('draws four live cards and no taken line before anyone has picked', () => {
		const cards = cardsOf(draftBody({ seat: BEA, draft: [] }));
		expect(cards).toHaveLength(4);
		expect(cards.some((c) => c.disabled || c.text.includes('Taken by'))).toBe(false);
	});

	it("a watcher's copy names the picker on the Taken by line, and is otherwise the picker's screen", () => {
		// CYR watches BEA's screen: bea took perform steps, so it is "Taken by bea" there.
		const copy = draftBody({ seat: CYR, draft: TWO_PICKS, copyOf: BEA });
		expect(namesUnwrapped(copy)).toBe(
			namesUnwrapped(draftBody({ seat: BEA, draft: TWO_PICKS })).replaceAll('Taken by you', 'Taken by bea'),
		);
		expect(cardsOf(copy)[3].text).toContain('Taken by bea');
	});

	it('names the copied picker\'s own picks too, and never says "you" to the picker or the watcher', () => {
		// Three picks made, so ada is the next picker and CYR watches ADA's screen: ada took control
		// leverage, so the copy says "Taken by ada" on it; bea's two picks say "Taken by bea".
		const three: Pick[] = [
			{ option: 'perform_steps', player_id: BEA },
			{ option: 'control_leverage', player_id: ADA },
			{ option: 'keep_or_change_target', player_id: BEA },
		];
		const copy = cardsOf(draftBody({ seat: CYR, draft: three, copyOf: ADA }));
		expect(copy[0].text).toContain('Taken by ada');
		expect(copy[1].text).toContain('Taken by bea');
		expect(copy[3].text).toContain('Taken by bea');
		expect(copy.map((c) => c.text).join(' ')).not.toContain('Taken by you');
	});

	it('keeps the Pick button for the next picker, with the untaken cards live', () => {
		const body = draftBody({ seat: BEA, draft: TWO_PICKS });
		expect(textOf(body)).toContain('Pick option');
		expect(textOf(body)).toContain('2 of 4 picked.');
		expect(cardsOf(body)[1].tag).not.toMatch(/aria-disabled="true"/);
	});

	it('reads "pick whichever" when every card still untaken is inert', () => {
		// Seek Answers: control leverage and perform steps are live, keep assets and keep or change
		// target are not. With the two live ones taken, only inert cards are left for ada's pick.
		const three: Pick[] = [
			{ option: 'perform_steps', player_id: BEA },
			{ option: 'control_leverage', player_id: ADA },
			{ option: 'keep_or_change_target', player_id: BEA },
		];
		expect(textOf(draftBody({ seat: ADA, draft: three, targetType: 'seek_answers' }))).toContain('pick whichever');
	});

	it('does not read "pick whichever" while a live card is untaken, though a taken card is inert', () => {
		// Seek Answers: keep assets is taken (inert, but taken); perform steps is still live and untaken.
		const withInertTaken: Pick[] = [
			{ option: 'keep_assets', player_id: BEA },
			{ option: 'control_leverage', player_id: ADA },
		];
		const body = draftBody({ seat: BEA, draft: withInertTaken, targetType: 'seek_answers' });
		expect(textOf(body)).not.toContain('pick whichever');
		expect(cardsOf(body)[2].disabled).toBe(true);
	});
});
