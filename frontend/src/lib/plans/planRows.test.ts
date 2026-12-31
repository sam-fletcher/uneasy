import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import type { IneligibleCode, Plan, PlanToken, PlanType, Ranking } from '#lib/api/index.js';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';
import RankMark from '#lib/components/plans/RankMark.svelte';
import PlanRow from '#lib/components/plans/PlanRow.svelte';
import { delayWord, rankMarkName, reasonParts, reasonText, REASON_WORD, type ReasonInput } from './planRows';

const NAMES: Record<number, string> = { 1: 'alice', 2: 'bob', 3: 'carol' };
const nameOf = (id: number) => NAMES[id];

function rank(playerID: number, category: 'power' | 'knowledge' | 'esteem', r: number): Ranking {
	return { id: playerID * 10 + r, game_id: 1, player_id: playerID, category, rank: r };
}

function input(over: Partial<ReasonInput> & { code: IneligibleCode; planType: PlanType }): ReasonInput {
	return {
		subjectID: 1,
		isYou: true,
		currentRow: 6,
		endingMode: 'smooth_landing',
		tokens: [],
		rankings: [],
		plans: [],
		...over,
	};
}
const text = (i: ReasonInput, track: 'power' | 'knowledge' | 'esteem') => reasonText(reasonParts(i, track), nameOf);

describe('the delay beside the chevron', () => {
	it('says rows for a fixed delay, by vote for the two voted plans, at target for Make Demands', () => {
		expect(delayWord('propose_decree', false)).toEqual({ text: '4 rows', warn: false });
		expect(delayWord('host_festivity', false).text).toBe('6 rows');
		expect(delayWord('make_war', false).text).toBe('By vote');
		expect(delayWord('clandestinely_liaise', false).text).toBe('By vote');
		expect(delayWord('make_demands', false).text).toBe('At target');
	});
	it('the Explosive Finale replaces the delay with the warning, for any plan', () => {
		expect(delayWord('host_festivity', true)).toEqual({ text: 'Finale', warn: true });
	});
});

describe('the reason words', () => {
	it('are the six the owner ruled, one per code', () => {
		expect([
			REASON_WORD.cant_fit,
			REASON_WORD.blocked,
			REASON_WORD.prepared,
			REASON_WORD.no_target,
			REASON_WORD.censured,
			REASON_WORD.attempted,
		]).toEqual(["Can't fit", 'Blocked', 'Prepared', 'No target', 'Censured', 'Attempted']);
	});
});

describe('the one plain sentence', () => {
	const tokens: PlanToken[] = [{ plan_type: 'seek_answers', player_id: 3 }];
	const rankings = [rank(3, 'knowledge', 2), rank(1, 'knowledge', 3)];

	it('never says "token"', () => {
		for (const code of Object.keys(REASON_WORD) as IneligibleCode[]) {
			for (const isYou of [true, false]) {
				expect(text(input({ code, planType: 'seek_answers', isYou, tokens, rankings }), 'knowledge')).not.toMatch(
					/token/i,
				);
			}
		}
	});

	it('blocked names the player who outranks the subject, for the focus player and for a watcher', () => {
		const mine = text(input({ code: 'blocked', planType: 'seek_answers', tokens, rankings }), 'knowledge');
		expect(mine).toBe(
			'carol prepared it first and outranks you on Knowledge. It frees up once every Knowledge plan has been prepared.',
		);
		const watcher = text(
			input({ code: 'blocked', planType: 'seek_answers', tokens, rankings, isYou: false }),
			'knowledge',
		);
		expect(watcher).toBe(
			'carol prepared it first and outranks alice on Knowledge. It frees up once every Knowledge plan has been prepared.',
		);
	});

	it('blocked ignores a holder the subject outranks', () => {
		const lower = [rank(1, 'knowledge', 2), rank(3, 'knowledge', 3)];
		const t = text(input({ code: 'blocked', planType: 'seek_answers', tokens, rankings: lower }), 'knowledge');
		expect(t).toContain('A higher-ranked player'); // defensive: the server said blocked, the board disagrees
	});

	it('prepared gives the row it was prepared on', () => {
		const plans = [
			{ preparer_id: 1, plan_type: 'propose_decree', status: 'pending', prepared_at_row: 3 },
		] as unknown as Plan[];
		expect(text(input({ code: 'prepared', planType: 'propose_decree', plans }), 'power')).toBe(
			'You prepared this plan on row 3. You can prepare it again once every Power plan has been prepared.',
		);
		expect(text(input({ code: 'prepared', planType: 'propose_decree', plans, isYou: false }), 'power')).toBe(
			'alice prepared this plan on row 3. alice can prepare it again once every Power plan has been prepared.',
		);
	});

	it('cant_fit says where it lands and which ending refuses it', () => {
		expect(text(input({ code: 'cant_fit', planType: 'host_festivity', currentRow: 8 }), 'esteem')).toBe(
			'Lands on row 14, past the end of the record. Under a Smooth Landing no plan may land there.',
		);
		expect(
			text(
				input({ code: 'cant_fit', planType: 'host_festivity', currentRow: 8, endingMode: 'explosive_finale' }),
				'esteem',
			),
		).toBe('Lands on row 14, past the end of the record. Your one Explosive Finale plan is already spent.');
		expect(
			text(
				input({
					code: 'cant_fit',
					planType: 'host_festivity',
					currentRow: 8,
					endingMode: 'explosive_finale',
					isYou: false,
				}),
				'esteem',
			),
		).toBe('Lands on row 14, past the end of the record. alice’s one Explosive Finale plan is already spent.');
		expect(text(input({ code: 'cant_fit', planType: 'make_war', endingMode: null }), 'power')).toBe(
			'Its delay would land it past the end of the record. The table hasn’t settled how the game ends yet.',
		);
	});

	it('censured and attempted speak of the subject, for either viewer', () => {
		expect(text(input({ code: 'censured', planType: 'spread_rumors' }), 'esteem')).toBe(
			"Your Spread Propaganda was censured, so your next plan can't be an Esteem plan.",
		);
		expect(text(input({ code: 'censured', planType: 'spread_rumors', isYou: false }), 'esteem')).toBe(
			"alice’s Spread Propaganda was censured, so their next plan can't be an Esteem plan.",
		);
		expect(text(input({ code: 'attempted', planType: 'make_war' }), 'power')).toContain(
			'Your Make War fell through on this row',
		);
		// What to do is an instruction: a watcher's copy keeps it, and names only whose plan it was.
		expect(text(input({ code: 'attempted', planType: 'make_war', isYou: false }), 'power')).toBe(
			'alice’s Make War fell through on this row: its delay vote put it past the end of the record. Try it again on a later row, or prepare a different plan.',
		);
	});

	it('no target says so plainly when nothing has been prepared', () => {
		expect(text(input({ code: 'no_target', planType: 'make_demands' }), 'power')).toBe(
			'Nothing has been prepared yet, so there is no plan to demand against.',
		);
		const plans = [{ preparer_id: 3, plan_type: 'seek_answers', status: 'pending' }] as unknown as Plan[];
		expect(text(input({ code: 'no_target', planType: 'make_demands', plans }), 'power')).toContain(
			'Every plan still to resolve is your own',
		);
	});

	it('an unknown or missing code still says something', () => {
		for (const code of ['something_new', undefined] as unknown as IneligibleCode[]) {
			expect(text(input({ code, planType: 'make_war' }), 'power')).not.toBe('');
		}
	});

	it('no target reads right for a watcher', () => {
		const plans = [{ preparer_id: 3, plan_type: 'seek_answers', status: 'pending' }] as unknown as Plan[];
		expect(text(input({ code: 'no_target', planType: 'make_demands', isYou: false, plans }), 'power')).toContain(
			'is alice’s own, a war, a demand',
		);
	});
});

describe('the rank mark', () => {
	it('has an accessible name for every mark, about the next update only', () => {
		expect(rankMarkName('up', 1)).toBe('Climbs one place at the next rank update');
		expect(rankMarkName('up', 2)).toBe('Climbs two places at the next rank update');
		expect(rankMarkName('down', 1)).toBe('Falls one place at the next rank update, even so');
		expect(rankMarkName('hold', 0)).toBe('Holds the rank at the next rank update; it stops a fall');
		expect(rankMarkName('', 0)).toBe('');
	});

	it('is a named picture, and draws nothing (but keeps its slot) when there is no mark', () => {
		const up = render(RankMark, { props: { mark: 'up', shift: 1 } }).body;
		expect(up).toContain('role="img"');
		expect(up).toContain('aria-label="Climbs one place at the next rank update"');
		const none = render(RankMark, { props: { mark: '' } }).body;
		expect(none).not.toContain('<svg');
		expect(none).toContain('rank-mark');
	});
});

describe('a plan row', () => {
	const row = (over: Record<string, unknown> = {}) =>
		render(PlanRow, {
			props: { id: 'r', title: 'Spread Rumors', word: '4 rows', open: false, onToggle: () => {}, ...over },
		}).body;

	it('has a 44px-tall pressable head that says whether it is open', () => {
		expect(row()).toContain('aria-expanded="false"');
		expect(row({ open: true })).toContain('aria-expanded="true"');
		expect(row({ open: true })).toContain('id="r"');
	});
	it('has no subtitle unless the plan has been prepared', () => {
		expect(row()).not.toContain('Prepared by');
		const alice = { id: 1, display_name: 'alice', token_color: '#fff', seat_order: 0 };
		expect(row({ preparedBy: [alice] })).toContain('Prepared by');
	});
	it('the finale warning carries a mark as well as the word', () => {
		expect(row({ warn: true, word: 'Finale' })).toContain('<svg');
	});
});

describe("every preparation form's main button names its plan", () => {
	const FORMS: [PlanType, string][] = [
		['chronicle_histories', 'plans/histories/PrepForm.svelte'],
		['exchange_courtiers', 'plans/courtiers/PrepForm.svelte'],
		['make_demands', 'plans/demand/PrepForm.svelte'],
		['make_introductions', 'plans/introductions/PrepForm.svelte'],
		['propose_decree', 'plans/decree/PrepForm.svelte'],
		['spread_propaganda', 'plans/propaganda/PrepForm.svelte'],
		['propose_duel', 'plans/duel/PrepForm.svelte'],
		['host_festivity', 'plans/festivity/PrepForm.svelte'],
		['clandestinely_liaise', 'plans/liaise/PrepForm.svelte'],
		['spread_rumors', 'plans/rumors/PrepForm.svelte'],
		['seek_answers', 'plans/seek/PrepForm.svelte'],
		['make_war', 'plans/war/PrepForm.svelte'],
	];
	it('reads "Prepare to <Plan>" in each of the twelve', () => {
		for (const [pt, file] of FORMS) {
			const src = readFileSync(join(__dirname, '..', 'components', file), 'utf8');
			expect(src, file).toContain(`'Prepare to ${PLAN_SHORT[pt]}'`);
			expect(src, file).not.toContain("'Prepare Plan'");
		}
	});
});
