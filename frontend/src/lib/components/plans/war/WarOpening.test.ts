import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import WarOpening from './WarOpening.svelte';
import type { Plan, Player, WarStateResponse } from '#lib/api/index.js';

// What every war step opens with, in the ruled order ("The war's screens", owner, 2027-01-01):
// what can happen (or that the war is over), the two sides, then the casus belli.

const players = [
	{ id: 1, display_name: 'Ana' },
	{ id: 2, display_name: 'Ben' },
	{ id: 3, display_name: 'Cy' },
] as Player[];

const plan = { id: 1, preparer_id: 1, preparation_notes: 'The salt road was closed.' } as Plan;

const active = {
	status: 'active',
	end_reason: null,
	ended_at_row: null,
	participants: [
		{ player_id: 1, side: 1, surrendered_at_row: null },
		{ player_id: 2, side: 2, surrendered_at_row: null },
		{ player_id: 3, side: 1, surrendered_at_row: 4 },
	],
} as unknown as WarStateResponse;
const ended = { ...active, status: 'ended', end_reason: 'surrender', ended_at_row: 4 } as WarStateResponse;

const draw = (war: WarStateResponse | null) => render(WarOpening, { props: { war, plan, players } }).body;
const said = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ');
const at = (html: string, words: string) => {
	const i = said(html).indexOf(words);
	expect(i, words).toBeGreaterThanOrEqual(0);
	return i;
};
const toggle = /<button[^>]*aria-expanded="false"[^>]*>[\s\S]*?What can happen/;

describe('WarOpening', () => {
	it('reads what can happen, then who is fighting, then why', () => {
		const body = draw(active);
		expect(body).toMatch(toggle);
		const order = ['What can happen', 'Ana', 'against', 'Ben', 'casus belli', 'The salt road was closed.'];
		const places = order.map((w) => at(body, w));
		expect(places).toEqual([...places].sort((a, b) => a - b));
	});

	it('draws each side’s players with their shapes, and who has surrendered', () => {
		const body = draw(active);
		const [one, two] = body.split('data-side="2"');
		expect(said(one)).toContain('Cy');
		expect(said(one)).toContain('surrendered');
		expect(said(two.split('casus belli')[0])).not.toContain('surrendered');
		expect(body.match(/class="player-shape/g)?.length).toBe(3);
	});

	it('says the war is over, in words, where what can happen was', () => {
		const body = draw(ended);
		expect(body).not.toContain('What can happen');
		expect(at(body, 'The war is over.')).toBeLessThan(at(body, 'against'));
		expect(said(body)).toContain('a side surrendered');
		expect(said(body)).not.toContain('(surrender)');
	});

	it('has the casus belli alone until the war is read', () => {
		const body = draw(null);
		expect(said(body)).toContain('The salt road was closed.');
		expect(body).not.toContain('What can happen');
		expect(said(body)).not.toContain('against');
	});
});
