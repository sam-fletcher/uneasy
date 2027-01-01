import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import WarStatus from './WarStatus.svelte';
import CostOfBattle from './CostOfBattle.svelte';
import type { Plan, Player, WarStateResponse } from '#lib/api/index.js';

// An ended war can still hold a surrender claim that gates the row. The
// claimant gets their own form; everyone else should be told whose move it is.

const players = [
	{ id: 1, display_name: 'Ana' },
	{ id: 2, display_name: 'Ben' },
	{ id: 3, display_name: 'Cy' },
] as Player[];

// Ana declared war on Ben.
// The chip whose words (tags and comments gone) are `label`: a name inside is its own span.
const chipFor = (body: string, label: string) =>
	[...body.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)]
		.map((m) => m[0])
		.find(
			(b) =>
				b
					.replace(/<!--[\s\S]*?-->/g, '')
					.replace(/<[^>]+>/g, '')
					.trim() === label,
		) ?? '';

const plan = {
	id: 1,
	plan_type: 'make_war',
	preparer_id: 1,
	status: 'resolved',
	row_number: 4,
	resolution_data: JSON.stringify({ make_war: { enemy_player_ids: [2] } }),
} as Plan;

const ended = {
	war_id: 1,
	origin_plan_id: 1,
	status: 'ended',
	end_reason: 'surrender',
	ended_at_row: 4,
	participants: [
		{ player_id: 1, side: 1, surrendered_at_row: null },
		{ player_id: 2, side: 2, surrendered_at_row: 4 },
	],
	outstanding_costs: [],
	open_claims: [{ id: 1, surrendered_id: 2, claimant_id: 1 }],
	join_open: false,
	short_to_join: [],
	next_join_row: 5,
} as unknown as WarStateResponse;

// In the cost of battle, where a war under way can be joined; `between` is the same war outside it.
const active = {
	...ended,
	status: 'active',
	end_reason: null,
	ended_at_row: null,
	open_claims: [],
	join_open: true,
	peace_barred: [],
} as unknown as WarStateResponse;
const between = { ...active, join_open: false } as unknown as WarStateResponse;

const noop = () => {};
const props = (currentPlayerID: number | null, war = ended, over: Record<string, unknown> = {}) => ({
	war,
	plan,
	players,
	currentPlayerID,
	amParticipant: currentPlayerID !== 3,
	begun: true,
	onChanged: noop,
	rereadWar: noop,
	setError: noop,
	...over,
});

describe('WarStatus after a surrender', () => {
	it('tells a bystander who is choosing what to take', () => {
		const { body } = render(WarStatus, { props: props(3) });
		const said = body
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
		expect(said).toContain('Ana is choosing one of');
		expect(said).toContain("Ben's assets to take");
	});

	it('does not repeat the note to the claimant, who has the form', () => {
		const { body } = render(WarStatus, { props: props(1) });
		expect(body).not.toContain('is choosing one of');
	});

	it('says nothing once the claim is taken', () => {
		const { body } = render(WarStatus, { props: props(3, { ...ended, open_claims: [] } as WarStateResponse) });
		expect(body).not.toContain('is choosing one of');
	});

	it('offers nothing to join once the war is over', () => {
		const { body } = render(WarStatus, { props: props(3) });
		expect(body).not.toContain('You’re not in this war');
	});
});

describe('the way in, for someone outside the war', () => {
	it('is three chips named for the leaders, and a main button that waits for a pick', () => {
		const { body } = render(WarStatus, { props: props(3, active) });
		expect(body).toContain('You’re not in this war.');
		for (const label of ['Join Ana', 'Join Ben', 'Stay out']) expect(chipFor(body, label), label).not.toBe('');
		expect(chipFor(body, 'Join Ana')).toMatch(/class="player-name"[^>]*--player-name-color/);
		// Nothing is picked yet: every chip is unpressed, and there is no cost to
		// read, so the one main button is greyed out and says there is a choice.
		expect(body.match(/aria-pressed="false"/g)?.length).toBe(3);
		expect(body).not.toContain('aria-pressed="true"');
		expect(body).toMatch(/<button[^>]*\bdisabled\b[^>]*>Choose an option<\/button>/);
		expect(body).not.toContain('entry payment');
	});

	it('has no payment in the delay vote, where joining is free', () => {
		const { body } = render(WarStatus, { props: props(3, between, { begun: false }) });
		// The chips are live (the war has no row, so there is no cost step to wait for)
		// and no line says when; the wording of the free join is warText's (see its tests).
		expect(body).not.toMatch(/<button[^>]*\bdisabled\b[^>]*>(?:<!---->)?\s*Join Ana/);
		expect(body).not.toContain('You can join at the start of row');
		expect(body).not.toContain('How you pay');
	});

	it('does not offer Join Side 1 any more', () => {
		const { body } = render(WarStatus, { props: props(3, active) });
		expect(body).not.toContain('Join Side');
		expect(body).not.toContain('Stay out of it');
	});

	it('is not shown to someone who is in the war', () => {
		for (const id of [1, 2]) {
			const { body } = render(WarStatus, { props: props(id, active) });
			expect(body).not.toContain('You’re not in this war');
			expect(body).not.toContain('Choose an option');
		}
	});
});

// A war under way is joined only in the cost of battle (owner, 2026-11-30). Outside it the
// two Join chips are faint and a line names the row; Stay out stays live.
describe('the way in, outside the cost of battle', () => {
	it('greys the Join chips, keeps Stay out live, and names the row', () => {
		const { body } = render(WarStatus, { props: props(3, between) });
		expect(chipFor(body, 'Join Ana')).toMatch(/\bdisabled\b/);
		expect(chipFor(body, 'Join Ben')).toMatch(/\bdisabled\b/);
		expect(chipFor(body, 'Stay out')).not.toMatch(/\bdisabled\b/);
		const said = body
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
		expect(said).toContain('You can join at the start of row 5, when the cost of battle is next paid.');
		expect(said).toContain('one payment against each opponent');
	});

	it('has no join button and no payment form', () => {
		const { body } = render(WarStatus, { props: props(3, between) });
		expect(body).not.toContain('Choose an option');
		expect(body).not.toContain('How you pay');
	});

	it('is live in the cost of battle: the chips can be pressed', () => {
		const { body } = render(WarStatus, { props: props(3, active) });
		expect(chipFor(body, 'Join Ana')).not.toMatch(/\bdisabled\b/);
		expect(chipFor(body, 'Join Ben')).not.toMatch(/\bdisabled\b/);
		expect(body).not.toContain('You can join at the start of row');
	});

	it('leaves the way in to the play area while the sheet points there', () => {
		const { body } = render(WarStatus, { props: props(3, active, { settledInPlay: true }) });
		expect(body).not.toContain('You’re not in this war');
	});
});

// "Still to pay" (owner, 2027-01-01): under the payer's own controls, one line per payer with
// every opponent they owe, and gone while peace terms are on the table.
describe('CostOfBattle: "Still to pay"', () => {
	const owing = {
		...active,
		join_open: false,
		outstanding_costs: [
			{ payer_id: 1, opponent_id: 2 },
			{ payer_id: 1, opponent_id: 3 },
			{ payer_id: 2, opponent_id: 1 },
		],
	} as unknown as WarStateResponse;
	const draw = (war: WarStateResponse) =>
		render(CostOfBattle, {
			context: screenContext(1),
			props: {
				war,
				planID: 1,
				players,
				assets: [],
				currentPlayerID: 1,
				amFullParticipant: true,
				onChanged: noop,
				rereadWar: noop,
				setError: noop,
			},
		}).body;

	it('has one line per payer, below their controls', () => {
		const body = draw(owing);
		expect(body.match(/class="owed-line/g)?.length).toBe(2);
		expect(body.indexOf('How you pay')).toBeLessThan(body.indexOf('Still to pay'));
	});

	it('is gone while peace terms are on the table', () => {
		const body = draw({
			...owing,
			open_proposal: { id: 1, proposer_id: 2, status: 'open', terms: 'x', votes: [], awaiting: [] },
		});
		expect(body).not.toContain('Still to pay');
		expect(body).not.toContain('owed-line');
	});
});

// A payment waits while any spoils are untaken, and a refused or withdrawn proposer can't offer
// peace again this row (RULINGS, Make War).
describe('CostOfBattle: what shuts the payer out', () => {
	const owing = {
		...active,
		join_open: false,
		outstanding_costs: [{ payer_id: 1, opponent_id: 2 }],
	} as unknown as WarStateResponse;
	const said = (html: string) =>
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
	const draw = (war: WarStateResponse, over: Record<string, unknown> = {}) =>
		render(CostOfBattle, {
			context: screenContext(1),
			props: {
				war,
				planID: 1,
				players,
				assets: [],
				currentPlayerID: 1,
				amFullParticipant: true,
				onChanged: noop,
				rereadWar: noop,
				setError: noop,
				...over,
			},
		}).body;
	const peaceChip = (body: string) => /<button[^>]*>(?:<!--[^>]*-->|\s)*Propose peace/.exec(body)?.[0] ?? '';

	it('shows no form, and says why, while spoils are untaken', () => {
		const body = draw(owing, { waitsOnSpoils: true });
		expect(body).not.toContain('Your cost of battle');
		expect(said(body)).toContain('The spoils of war are taken first.');
		expect(said(body)).toContain('Still to pay');
	});

	it('shuts Propose peace to a barred payer, and says until when', () => {
		const free = draw(owing);
		expect(peaceChip(free)).not.toBe('');
		expect(peaceChip(free)).not.toContain('disabled');
		expect(said(free)).not.toContain('propose peace in this war again');

		const barred = draw({ ...owing, peace_barred: [1] } as unknown as WarStateResponse);
		expect(peaceChip(barred)).toContain('disabled');
		expect(said(barred)).toContain("You can't propose peace in this war again until the next row.");
	});
});

// The game waits on one war at a time (RULINGS, Make War): a younger war that owes its
// cost of battle waits behind the older one, so its front payer is shown no form.
describe('CostOfBattle while an older war pays first', () => {
	const owing = {
		...active,
		join_open: false,
		outstanding_costs: [{ payer_id: 1, opponent_id: 2 }],
	} as unknown as WarStateResponse;
	const said = (html: string) =>
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
	const draw = (war: WarStateResponse, as = 1) =>
		render(CostOfBattle, {
			context: screenContext(as),
			props: {
				war,
				planID: 1,
				players,
				assets: [],
				currentPlayerID: as,
				amFullParticipant: as === 1,
				onChanged: noop,
				rereadWar: noop,
				setError: noop,
			},
		}).body;

	it("gives the front payer their form when it is this war's turn", () => {
		const body = draw(owing);
		expect(body).toContain('Your cost of battle');
		expect(said(body)).not.toContain('The older war pays');
	});

	it('shows the front payer no form, and says why, while an older war owes', () => {
		const body = draw({ ...owing, waits_on_older_war: true } as unknown as WarStateResponse);
		expect(body).not.toContain('Your cost of battle');
		expect(said(body)).toContain('The older war pays its cost of battle first.');
	});

	it('says why to a surrendered player too, and leaves one outside the war to the join line', () => {
		const waiting = { ...owing, waits_on_older_war: true } as unknown as WarStateResponse;
		expect(said(draw(waiting, 2))).toContain('The older war pays');
		expect(said(draw(waiting, 3))).not.toContain('The older war pays');
	});
});
