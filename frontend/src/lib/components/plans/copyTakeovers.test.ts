import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import SimultaneousRevealInput from './SimultaneousRevealInput.svelte';
import CostOfBattle from './war/CostOfBattle.svelte';
import WarStatus from './war/WarStatus.svelte';
import type { Plan, SimultaneousReveal, WarStateResponse } from '#lib/api/index.js';
import { warViewerView } from '#lib/war/warViewer.js';
import StepHeading from '#lib/components/shared/StepHeading.svelte';
import { whileYouWaitHeading } from '#lib/table/stepHeading.js';
import { PEACE_TERMS_LABEL, WAR_JOIN_LABEL } from '#lib/plans/stepLabels/make_war.js';
import PeaceFlow from './war/PeaceFlow.svelte';

// Round 16: the page's own takeovers (a delay reveal, a war's cost of battle) are a copy of the first
// waiting player's screen, drawn as them. Two things must hold. The copy is 1:1 with that player's own
// screen (the ballot is theirs and empty; the payer's form is theirs and empty), and nothing the
// viewer may not see gets in: no face before the reveal (the actor's or anyone else's), and no war payment
// before it is paid. What the viewer's OWN part adds is drawn from the viewer's own payload.

const A = 1; // the first player the game waits on
const V = 2; // the viewer
const C = 3;
const PLAYERS = [
	{ id: A, display_name: 'ravi' },
	{ id: V, display_name: 'sol' },
	{ id: C, display_name: 'mei' },
];
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const noop = () => {};

// The reveal widget listens for window events, which a server render has none of.
beforeAll(() => {
	(globalThis as { window?: unknown }).window = { addEventListener() {}, removeEventListener() {} };
});
afterAll(() => {
	delete (globalThis as { window?: unknown }).window;
});

// ── The delay ballot ─────────────────────────────────────────────────────────

// As the server sends it to the VIEWER (V): V's own face is there, A has not submitted, and C has, with
// the face masked. Two faces are planted where a server fault could put them (C's, and V's own for the
// bystander cases) so a copy that drew from the wrong entry would print them.
const reveal = (over: Partial<SimultaneousReveal> = {}): SimultaneousReveal =>
	({
		id: 5,
		game_id: 1,
		plan_id: 9,
		reveal_type: 'make_war_delay',
		is_complete: false,
		result_delay: null,
		entries: [
			{ player_id: A, face: null, revealed_at: null },
			{ player_id: V, face: 4, revealed_at: '2026-12-01T10:00:00Z' },
			{ player_id: C, face: 6, revealed_at: '2026-12-01T10:05:00Z' },
		],
		...over,
	}) as SimultaneousReveal;

const ballot = (props: Record<string, unknown>) =>
	render(SimultaneousRevealInput, {
		props: {
			revealID: 5,
			currentPlayerID: A,
			players: PLAYERS as never,
			participants: [A, V, C].map((id) => ({ player_id: id, name_id: id })),
			initial: reveal(),
			...props,
		},
	}).body;

describe("the delay ballot: a copy is the first waiting player's own, empty", () => {
	const pressed = (html: string) => (html.match(/aria-pressed="true"/g) ?? []).length;

	it("draws the actor's empty ballot for a bystander, with no face and no ballot of their own", () => {
		const html = ballot({ viewerSeats: [] }); // the viewer is not a participant
		expect(pressed(html)).toBe(0); // nobody's pick is on a chip
		expect(html).toMatch(/<button[^>]*\bdisabled\b[^>]*>Submit<\/button>/);
		expect(html).not.toContain('Your locked ballot');
		expect(textOf(html)).toContain('2 of 3 submitted.');
	});

	it("never prints anyone's face while the reveal is open, whoever the entries name", () => {
		// V's face is 4 and C's 6: for a bystander neither is a pick, a sentence or a locked ballot.
		const html = ballot({ viewerSeats: [] });
		expect(pressed(html)).toBe(0);
		// The picker's own numerals (1–6) are text too; outside the buttons, no number is told.
		expect(textOf(html.replace(/<button[\s\S]*?<\/button>/g, ''))).not.toMatch(/\b[46]\b/);
		expect((html.match(/aria-label="Pick \d"/g) ?? []).length).toBe(6); // the faces to pick from, one to six
	});

	it("a face on the drawn-as player's OWN entry never becomes a pick in their copy", () => {
		// The server masks it (the actor has not submitted), but if a submitted face ever reached the entry of the
		// player the screen is drawn as, a copy must still not highlight it or seed it: only the viewer's own face
		// is ever read, and only for the viewer's seats.
		const planted = reveal({
			entries: [
				{ player_id: A, face: 5, revealed_at: '2026-12-01T10:00:00Z' },
				{ player_id: V, face: null, revealed_at: null },
				{ player_id: C, face: null, revealed_at: null },
			],
		});
		const copy = ballot({ viewerSeats: [], initial: planted });
		expect(pressed(copy)).toBe(0);
		expect(copy).not.toContain('Your locked ballot');
		// …whereas A's OWN live screen, drawn as A with no copy, does seed it: the test tells the two apart.
		expect(pressed(ballot({ initial: planted }))).toBe(1);
	});

	it("draws a finished viewer's OWN locked ballot beside the copy, and no one else's", () => {
		const html = ballot({ viewerSeats: [V] });
		expect(html).toContain('data-watching="off"'); // the viewer's own: normal colours, not grey
		const own = html.slice(html.indexOf('Your locked ballot'));
		expect(own).toMatch(/<button[^>]*aria-pressed="true"[^>]*aria-label="Your pick 4"/); // locked, 4 chosen
		expect((own.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
		expect(own).toMatch(
			/<button[^>]*\bdisabled\b[^>]*aria-label="Your pick 4"|<button[^>]*aria-label="Your pick 4"[^>]*\bdisabled\b/,
		);
		expect(own).not.toMatch(/aria-pressed="true"[^>]*aria-label="Your pick 6"/); // C's planted 6 stays out
		expect(pressed(html.slice(0, html.indexOf('Your locked ballot')))).toBe(0); // the copy above it stays empty
	});

	it("part ways is sealed like a face: no one's copy shows it, and only the viewer's own locked ballot may", () => {
		// V parted ways (0) and C's planted 6 is masked. In a bystander's copy, and in the empty ballot above the
		// viewer's own, "Part ways" is offered but chosen by no one.
		const parted = reveal({
			entries: [
				{ player_id: A, face: null, revealed_at: null },
				{ player_id: V, face: 0, revealed_at: '2026-12-01T10:00:00Z' },
				{ player_id: C, face: null, revealed_at: '2026-12-01T10:05:00Z' },
			],
		});
		const bystander = ballot({ viewerSeats: [], initial: parted, allowPartWays: true });
		expect(bystander).toContain('Part ways');
		expect(pressed(bystander)).toBe(0);
		expect(bystander).not.toContain('Your locked ballot');
		const viewer = ballot({ viewerSeats: [V], initial: parted, allowPartWays: true });
		const above = viewer.slice(0, viewer.indexOf('Your locked ballot'));
		const own = viewer.slice(viewer.indexOf('Your locked ballot'));
		expect(pressed(above)).toBe(0); // the copy's own ballot stays empty
		expect(own).toMatch(/<button[^>]*aria-pressed="true"[^>]*aria-label="Your pick: part ways"/);
		expect(own).toMatch(
			/<button[^>]*\bdisabled\b[^>]*aria-label="Your pick: part ways"|<button[^>]*aria-label="Your pick: part ways"[^>]*\bdisabled\b/,
		);
		expect((own.match(/aria-pressed="true"/g) ?? []).length).toBe(1); // no die is chosen with it
		// Only where the parting asks for it: the delay ballots offer no "Part ways".
		expect(ballot({ viewerSeats: [V], initial: parted })).not.toContain('Part ways');
	});

	it("a finished parting where someone parted ways says no delay, never 'Result delay: 0'", () => {
		const done = reveal({
			is_complete: true,
			result_delay: 0,
			entries: [
				{ player_id: A, face: 3, revealed_at: '2026-12-01T10:00:00Z' },
				{ player_id: V, face: 0, revealed_at: '2026-12-01T10:00:00Z' },
				{ player_id: C, face: 5, revealed_at: '2026-12-01T10:00:00Z' },
			],
		});
		const text = textOf(ballot({ viewerSeats: [V], initial: done, allowPartWays: true }));
		expect(text).toContain('parted ways');
		expect(text).not.toContain('Result delay');
		expect(textOf(ballot({ initial: reveal({ is_complete: true, result_delay: 4 }) }))).toContain('Result delay: 4');
	});

	it("says nothing of the viewer's own while their seat is still open", () => {
		const open = reveal({
			entries: [
				{ player_id: A, face: null, revealed_at: null },
				{ player_id: V, face: null, revealed_at: null },
				{ player_id: C, face: null, revealed_at: '2026-12-01T10:05:00Z' },
			],
		});
		expect(ballot({ viewerSeats: [V], initial: open })).not.toContain('Your locked ballot');
	});

	it('draws the faces for everyone once the reveal is complete, the same for every viewer', () => {
		const done = reveal({ is_complete: true, result_delay: 4 });
		const html = ballot({ viewerSeats: [V], initial: done });
		expect(textOf(html)).toContain('The reveal');
		expect(html).not.toContain('Your locked ballot');
	});

	it("takes the viewer's seats from the prop, whoever the screen is drawn as", () => {
		// The same locked ballot whether the copy is drawn as A or as C: it follows the viewer's seats.
		for (const as of [A, C]) {
			const html = ballot({ currentPlayerID: as, viewerSeats: [V] });
			expect(html).toMatch(/aria-pressed="true"[^>]*aria-label="Your pick 4"/);
		}
	});
});

// ── The delay ballot before its first read ───────────────────────────────────

// Each <button> in the markup, as its attributes and its words (up to its close tag).
const buttonsOf = (html: string) =>
	html
		.split('<button')
		.slice(1)
		.map((s) => s.slice(0, s.indexOf('</button>')));

describe('the delay ballot before its first read: drawn locked, and claiming nothing', () => {
	const unread = (props: Record<string, unknown> = {}) => ballot({ initial: null, ...props });

	it('draws the prompt, the six faces and Submit, all locked, and no pick', () => {
		const html = unread({ prompt: 'Pick a die face to set the delay' });
		expect(html).not.toContain('Loading reveal');
		expect(textOf(html)).toContain('Pick a die face to set the delay');
		const faces = buttonsOf(html).filter((b) => /aria-label="Pick \d"/.test(b));
		expect(faces).toHaveLength(6);
		for (const b of faces) expect(b).toMatch(/^[^>]*\bdisabled\b/);
		expect(html).toMatch(/<button[^>]*\bdisabled\b[^>]*>Submit<\/button>/);
		expect(html.match(/aria-pressed="true"/g) ?? []).toHaveLength(0);
	});

	it('claims no count, no waiting note, no ballot of the viewer and no "Submitted"', () => {
		for (const props of [{ viewerSeats: [V] }, { viewerSeats: [] }, {}]) {
			const text = textOf(unread(props));
			expect(text).not.toMatch(/submitted|All submissions|Your ballot|locked ballot/i);
		}
	});

	it('with no participants at all, still no count and no waiting note', () => {
		const html = unread({ participants: [] });
		expect(textOf(html)).not.toMatch(/submitted|All submissions/i);
		expect(buttonsOf(html).filter((b) => /aria-label="Pick \d"/.test(b))).toHaveLength(6);
	});

	it("offers 'Part ways' locked where the parting asks for it, and not in a delay ballot", () => {
		const parting = unread({ allowPartWays: true });
		const chip = buttonsOf(parting).find((b) => b.includes('Part ways'));
		expect(chip).toBeDefined();
		expect(chip).toMatch(/^[^>]*\bdisabled\b/);
		expect(parting.match(/aria-pressed="true"/g) ?? []).toHaveLength(0);
		expect(unread()).not.toContain('Part ways');
	});

	it("a copy drawn as another player is locked and empty, and the viewer's own ballot waits for the read", () => {
		const copy = unread({ viewerSeats: [V] });
		expect(copy).not.toContain('Your locked ballot');
		expect(copy.match(/aria-pressed="true"/g) ?? []).toHaveLength(0);
		const faces = buttonsOf(copy).filter((b) => /aria-label="Pick \d"/.test(b));
		expect(faces).toHaveLength(6); // not vacuously locked: the six are there to be locked
		for (const b of faces) expect(b).toMatch(/^[^>]*\bdisabled\b/);
	});

	it('with no reveal id (a finished plan), draws the same locked form and nothing it can send', () => {
		// The panel never mounts it without an id, but if it did, it is the locked form with no read to wait for.
		const html = unread({ revealID: null });
		const faces = buttonsOf(html).filter((b) => /aria-label="Pick \d"/.test(b));
		expect(faces).toHaveLength(6);
		for (const b of faces) expect(b).toMatch(/^[^>]*\bdisabled\b/);
		expect(html).toMatch(/<button[^>]*\bdisabled\b[^>]*>Submit<\/button>/);
		expect(html.match(/aria-pressed="true"/g) ?? []).toHaveLength(0);
	});
});

// ── The war: cost of battle, claims, the way in ──────────────────────────────

const asset = (id: number, name: string, owner_id: number) => ({
	id,
	name,
	owner_id,
	asset_type: 'resource',
	is_destroyed: false,
	is_main_character: false,
	is_leveraged: false,
	secret_count: 0,
	marginalia: [{ id: id * 10, text: `${name} note`, is_torn: false }],
});
// ravi pays against mei; sol (the viewer) owns assets too, with names that must never reach ravi's form.
const ASSETS = [asset(10, 'RaviLedger', A), asset(20, 'SolSecretPact', V), asset(30, 'MeiGarrison', C)];
const owing = {
	war_id: 1,
	origin_plan_id: 1,
	status: 'active',
	end_reason: null,
	ended_at_row: null,
	participants: [
		{ player_id: A, side: 1, surrendered_at_row: null },
		{ player_id: C, side: 2, surrendered_at_row: null },
	],
	outstanding_costs: [{ payer_id: A, opponent_id: C }],
	open_claims: [],
	open_proposal: null,
	peace_barred: [],
	join_open: true,
	short_to_join: [],
	next_join_row: 6,
	waits_on_older_war: false,
} as unknown as WarStateResponse;
const warPlan = {
	id: 1,
	plan_type: 'make_war',
	preparer_id: A,
	status: 'resolved',
	row_number: 4,
	resolution_data: JSON.stringify({ make_war: { enemy_player_ids: [C] } }),
} as unknown as Plan;

describe("the cost of battle: a copy is the payer's own form, empty", () => {
	const draw = (currentPlayerID: number) =>
		render(CostOfBattle, {
			context: screenContext(currentPlayerID, true),
			props: {
				war: owing,
				planID: 1,
				players: PLAYERS as never,
				assets: ASSETS as never,
				currentPlayerID,
				amFullParticipant: true,
				onChanged: noop,
				rereadWar: noop,
				setError: noop,
			},
		}).body;

	it("is the payer's form, drawn from the payer's assets and nothing the viewer owns", () => {
		// The page draws the takeover as ravi (the first payer), from the viewer's own payload of assets.
		const html = draw(A);
		expect(html).toContain("ravi's cost of battle");
		expect(textOf(html)).toContain('RaviLedger');
		expect(textOf(html)).not.toContain('SolSecretPact'); // the viewer's pact is not on ravi's form
	});
});

describe('the war takeovers: the first claimant or payer is who the copy is drawn as', () => {
	const ended = {
		...owing,
		status: 'ended',
		end_reason: 'surrender',
		ended_at_row: 4,
		outstanding_costs: [],
		participants: [
			{ player_id: A, side: 1, surrendered_at_row: null },
			{ player_id: C, side: 2, surrendered_at_row: 4 },
		],
		open_claims: [
			{ id: 1, surrendered_id: C, claimant_id: A },
			{ id: 2, surrendered_id: C, claimant_id: V },
		],
	} as unknown as WarStateResponse;
	const status = (currentPlayerID: number) =>
		textOf(
			render(WarStatus, {
				props: {
					war: ended,
					plan: warPlan,
					players: PLAYERS as never,
					assets: ASSETS as never,
					currentPlayerID,
					amParticipant: currentPlayerID !== V,
					begun: true,
					onChanged: noop,
					rereadWar: noop,
					setError: noop,
				},
			}).body,
		).replace(/ 's /g, "'s ");

	it("says, as the first claimant's own screen does, who else is still choosing", () => {
		expect(status(A)).toContain("sol is choosing one of mei's assets to take.");
		expect(status(A)).not.toContain('ravi is choosing');
	});
});

describe("what is the viewer's own inside a copy of a war step", () => {
	const ctx = (viewer: number, copy = true) => ({ currentPlayerID: A, viewerID: viewer, copy });
	const war = (over: Record<string, unknown> = {}) =>
		({
			...owing,
			participants: [
				{ player_id: A, side: 1, surrendered_at_row: null },
				{ player_id: C, side: 2, surrendered_at_row: null },
			],
			open_proposal: null,
			...over,
		}) as unknown as WarStateResponse;
	const delayPlan = { ...warPlan, status: 'pending', row_number: null } as Plan;

	it("a participant's seat is their own, not the player the screen is drawn as", () => {
		expect(warViewerView(ctx(C), war(), warPlan).viewerSeats).toEqual([C]); // drawn as A, viewer is C
		expect(warViewerView(ctx(V), war(), warPlan).viewerSeats).toEqual([]); // not in the war: no ballot
		expect(warViewerView({ currentPlayerID: A, copy: false }, war(), warPlan).viewerSeats).toBeUndefined(); // live
	});

	it("a vote shown beside the copy is the viewer's, not the one the screen is drawn as", () => {
		const open = war({
			open_proposal: {
				id: 1,
				proposer_id: A,
				terms: 't',
				votes: [
					{ player_id: C, accepted: true },
					{ player_id: A, accepted: false },
				],
				awaiting: [],
			},
		});
		expect(warViewerView(ctx(C), open, warPlan).viewerVote).toEqual({ player_id: C, accepted: true });
		expect(warViewerView(ctx(V), open, warPlan).viewerVote).toBeNull();
		expect(warViewerView({ currentPlayerID: C, copy: false }, open, warPlan).viewerVote).toBeNull(); // live: the panel's own line
	});

	it('the way in is offered only to an outsider, in the delay vote or the cost of battle, in a copy', () => {
		expect(warViewerView(ctx(V), war(), delayPlan).mayJoin).toBe(true); // delay vote: free
		expect(warViewerView(ctx(V), war({ join_open: true }), warPlan).mayJoin).toBe(true); // cost of battle
		expect(warViewerView(ctx(V), war({ join_open: false }), warPlan).mayJoin).toBe(false); // between
		expect(warViewerView(ctx(C), war(), delayPlan).mayJoin).toBe(false); // already in it
		expect(warViewerView(ctx(V), war({ status: 'ended' }), warPlan).mayJoin).toBe(false);
		expect(warViewerView({ currentPlayerID: V, copy: false }, war(), delayPlan).mayJoin).toBe(false); // a live screen has WarStatus's own
	});

	const terms = {
		id: 1,
		proposer_id: C,
		terms: 't',
		status: 'open' as const,
		votes: [{ player_id: C, accepted: true }],
		awaiting: [A],
	};

	it('Withdraw is offered to the proposer of open terms, in a copy, and to nobody else', () => {
		const open = war({ open_proposal: terms });
		expect(warViewerView(ctx(C), open, warPlan).mayWithdraw).toBe(true);
		expect(warViewerView(ctx(V), open, warPlan).mayWithdraw).toBe(false); // an outsider
		expect(warViewerView(ctx(A), open, warPlan).mayWithdraw).toBe(false); // a voter
		expect(warViewerView({ currentPlayerID: C, copy: false }, open, warPlan).mayWithdraw).toBe(false); // PeaceFlow's own
		expect(warViewerView(ctx(C), war(), warPlan).mayWithdraw).toBe(false); // no terms
		expect(warViewerView(ctx(C), war({ open_proposal: terms, status: 'ended' }), warPlan).mayWithdraw).toBe(false);
	});

	it("the proposer's own screen has Withdraw under the terms; a voter's has not", () => {
		const draw = (currentPlayerID: number) =>
			textOf(
				render(PeaceFlow, {
					props: {
						proposal: terms,
						planID: 9,
						players: PLAYERS as never,
						currentPlayerID,
						amFullParticipant: true,
						onChanged: noop,
						rereadWar: noop,
						setError: noop,
					},
				}).body,
			);
		expect(draw(C)).toContain('Withdraw');
		expect(draw(A)).not.toContain('Withdraw');
	});

	it('the panel draws that block below the copy, under "While you wait", live, for the viewer', () => {
		const src = readFileSync(join(__dirname, 'MakeWarPanel.svelte'), 'utf8');
		expect(src).toContain('warViewerView(ctx, war, plan)');
		// Owner, 2026-12-03: "Your move" read as the game waiting on the viewer. The heading is "While you wait"
		// over "Join a side" (owner, 2026-12-24), which is not the name of the step the copy is on.
		expect(src).toMatch(
			/<div data-watching="off" class="own-moves">[\s\S]*?<StepHeading heading=\{whileYouWaitHeading\(WAR_JOIN_LABEL\)\} \/>[\s\S]*?<AsPlayer playerID=\{viewerID\}>\s*<WarJoin\s[^>]*currentPlayerID=\{viewerID\}/,
		);
		expect(src).not.toContain('Your move</h3>');
	});

	it('the two moves are headed by what they are, not by the step the copy is on', () => {
		const heading = (label: string) =>
			textOf(render(StepHeading, { props: { heading: whileYouWaitHeading(label) } }).body);
		expect(heading(WAR_JOIN_LABEL)).toBe('While you wait . Join a side');
		expect(heading(PEACE_TERMS_LABEL)).toBe('While you wait . Your peace terms');
	});
});
