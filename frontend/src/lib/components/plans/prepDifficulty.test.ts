import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import DecreeForm from './decree/PrepForm.svelte';
import SeekForm from './seek/PrepForm.svelte';
import PropagandaForm from './propaganda/PrepForm.svelte';
import HistoriesForm from './histories/PrepForm.svelte';
import FestivityForm from './festivity/PrepForm.svelte';
import WarForm from './war/PrepForm.svelte';
import LiaiseForm from './liaise/PrepForm.svelte';
import DemandForm from './demand/PrepForm.svelte';
import { piecesIn } from './pieceTestKit';
import { prepCtx } from './prepCopyKit';
import type { PlanContext } from './types';
import { text } from '#lib/testing/html.js';

// Every preparation form shows its difficulty above the writing box (owner, 2026-12-31;
// docs/decisions/screen-anatomy/difficulty-without-status.md). The forms whose pick sets it are
// in DifficultyList.test.ts; here, the ones where nothing on the form changes it.

const players = [
	{ id: 1, display_name: 'alice', seat_order: 1, token_color: null },
	{ id: 2, display_name: 'bob', seat_order: 2, token_color: null },
];
const rank = (category: string, player_id: number, n: number) => ({ category, player_id, rank: n });
const rankings = (knowledge = 2) => [
	rank('power', 1, 4),
	rank('power', 2, 1),
	rank('knowledge', 1, knowledge),
	rank('esteem', 1, 2),
];

function draw(
	Form: Component<{ ctx: PlanContext }>,
	over: { viewer?: number; knowledge?: number; plans?: unknown[] } = {},
) {
	const ctx = prepCtx({
		viewer: over.viewer ?? 1,
		focus: 1,
		players,
		rankings: rankings(over.knowledge),
		plans: over.plans,
	});
	return render(Form, { props: { ctx } }).body;
}
const words = (html: string) => text(html).replace(/\s+/g, ' ');

describe('a difficulty nothing on the form changes comes first, above the writing box', () => {
	it.each([
		['Propose Decree', DecreeForm, 'power', 4],
		['Seek Answers', SeekForm, 'knowledge', 2],
		['Chronicle Histories', HistoriesForm, 'knowledge', 2],
		['Spread Propaganda', PropagandaForm, 'esteem', 2],
		['Host Festivity', FestivityForm, 'esteem', 4],
	])('%s: the preparer’s own %s rank', (_, Form, track, value) => {
		for (const viewer of [1, 2]) {
			const html = draw(Form, { viewer });
			expect(piecesIn(html)).toEqual([expect.objectContaining({ track, value, rankPlayer: 1 })]);
			expect(html.indexOf('data-value')).toBeLessThan(html.indexOf('<textarea'));
		}
	});

	it('only Host Festivity calls it the guests’, and names the host to a watcher', () => {
		expect(words(draw(FestivityForm))).toContain('Guest difficulty');
		expect(words(draw(FestivityForm))).toContain('so higher is better for you.');
		expect(words(draw(FestivityForm, { viewer: 2 }))).toMatch(/so higher is better for alice ?\./);
		expect(words(draw(SeekForm))).not.toContain('Guest');
	});

	it.each([
		[1, 'If more than 1 artifact is invoked, it rises to match.'],
		[2, 'If more than 2 artifacts are invoked, it rises to match.'],
	])('Chronicle Histories at Knowledge %i says when it rises', (knowledge, line) => {
		expect(words(draw(HistoriesForm, { knowledge }))).toContain(line);
	});

	it('Chronicle Histories at 6, the most there is, says nothing about rising', () => {
		expect(words(draw(HistoriesForm, { knowledge: 6 }))).not.toContain('rises');
	});
});

describe('a plan that never rolls says so just above the writing box', () => {
	it.each([
		['Make War', WarForm],
		['Clandestinely Liaise', LiaiseForm],
	])('%s', (_, Form) => {
		const html = draw(Form);
		expect(words(html)).toContain('Difficulty No roll');
		expect(html.indexOf('No roll')).toBeLessThan(html.indexOf('<textarea'));
	});
});

describe('Make Demands’ shut rows name what makes a number no rank sets', () => {
	const plan = (id: number, plan_type: string, extra: object = {}) => ({
		id,
		plan_type,
		preparer_id: 2,
		status: 'pending',
		row_number: 7,
		...extra,
	});
	const peers = (id: number, peer_count: number) =>
		plan(id, 'make_introductions', { resolution_data: JSON.stringify({ make_introductions: { peer_count } }) });

	it('counts the peers, one or more, and says "No roll" for a liaison, each with the gap', () => {
		const html = draw(DemandForm, { plans: [peers(1, 1), peers(2, 2), plan(3, 'clandestinely_liaise')] });
		const rows = (html.match(/<button[\s\S]*?<\/button>/g) ?? []).map(words);
		// bob is power 1 and alice 4: the gap is 3.
		expect(rows[0]).toMatch(/1 peer ?\+3 ?Diff\. 6/);
		expect(rows[1]).toMatch(/2 peers ?\+2 ?Diff\. 6/);
		expect(rows[2]).toMatch(/No roll ?\+3 ?Diff\. 3/);
		// The preparer's name, alone on its line, keeps their colour (owner, 2026-12-31).
		expect(html.match(/class="player-name[^"]*\bfixed\b/g)).toHaveLength(3);
	});
});
