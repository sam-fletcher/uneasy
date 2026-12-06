import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { pieceIn } from './pieceTestKit';
import SpreadRumorsPanel from './SpreadRumorsPanel.svelte';
import type { PlanContext } from './types';

// On a mar the rumor that spreads is about the preparer, so break and leverage
// land on the preparer's main character. The preparer, who is the victim of a
// take, must be told that — not that the plan's target asset (owned by the
// player making the demand) is hit.

const asset = (id: number, owner_id: number, name: string, is_main_character = false) =>
	({ id, owner_id, name, is_main_character, is_destroyed: false, is_leveraged: false }) as never;

function renderAsPreparer(currentPlayerID = 1, choices = ['take_asset', 'break_target', 'leverage_target']): string {
	const resolution = {
		spread_rumors: {
			pre_roll_done: true,
			rumor_text: 'A debt was never paid.',
			counter_rumor_text: 'The Duke hides a bastard.',
			pending_take_consent: {
				choices,
				result: 'mar',
				asset_ids: [3],
				victim_id: 1,
				requested_by: 2,
			},
		},
	};
	const plan = {
		id: 9,
		plan_type: 'spread_rumors',
		status: 'resolving',
		preparer_id: 1,
		target_asset_id: 20,
		preparation_notes: 'x',
		resolution_data: JSON.stringify(resolution),
	} as never;
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan],
		assets: [asset(1, 1, 'Preparer Main', true), asset(3, 1, 'Preparer Artifact'), asset(20, 2, 'Target Artifact')],
		players: [
			{ id: 1, display_name: 'ravi' },
			{ id: 2, display_name: 'sol' },
		] as never,
		rankings: [],
		currentPlayerID,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: 'mar',
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	return render(SpreadRumorsPanel, { props: { ctx, plan, mode: 'resolve' } }).body;
}

describe('SpreadRumorsPanel consent screen on a mar', () => {
	it('names the preparer’s main character, not the target asset', () => {
		const body = renderAsPreparer();
		expect(body).toContain('Consent needed');
		expect(body).toContain('also hits');
		expect(body).toContain('Preparer Main');
		// The target asset is a fact fixed at preparation: the preparation line says it ("about
		// Target Artifact"). The consent screen below it is about the main character instead.
		const consent = body.slice(body.indexOf('Consent needed'));
		expect(consent).not.toContain('Target Artifact');
	});
});

// A mar committed with nothing picked is recorded as choice_submitted with an empty
// make_mar_choices; the panel must read it as "choices made" and not offer the picker again.
function renderZeroPick(committed: boolean): string {
	const resolution = {
		spread_rumors: { pre_roll_done: true, rumor_text: 'A debt was never paid.', counter_rumor_text: 'x' },
		...(committed ? { choice_submitted: true } : {}),
	};
	const plan = {
		id: 9,
		plan_type: 'spread_rumors',
		status: 'resolving',
		preparer_id: 1,
		target_asset_id: 20,
		preparation_notes: 'x',
		resolution_data: JSON.stringify(resolution),
	} as never;
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan],
		assets: [asset(1, 1, 'Preparer Main', true), asset(20, 2, 'Target Artifact')],
		players: [
			{ id: 1, display_name: 'ravi' },
			{ id: 2, display_name: 'sol' },
		] as never,
		rankings: [],
		currentPlayerID: 2,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: 'mar',
		activeRoll: { id: 4, plan_id: 9, status: 'resolved' } as never,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	return render(SpreadRumorsPanel, { props: { ctx, plan, mode: 'resolve' } }).body;
}

describe('SpreadRumorsPanel mar after a zero-pick commit', () => {
	it('shows the picker while nothing is committed', () => {
		expect(renderZeroPick(false)).toContain('Apply choices');
	});

	it('does not offer the picker again', () => {
		expect(renderZeroPick(true)).not.toContain('Apply choices');
	});
});

// The difficulty used to show only in the dice panel's line. It is the meter now, for
// everyone, until the dice land, and it says which of the plan's two readings it is:
// a rumor about a main character is as hard as its owner's esteem STATUS (6 minus rank),
// any other asset as hard as the preparer's own esteem RANK. The two run opposite ways,
// which is what the number alone could not tell a player.
describe('SpreadRumorsPanel difficulty, before the dice', () => {
	function renderPreRoll(opts: {
		seat: number;
		targetIsMainCharacter: boolean;
		outcome?: 'make' | 'mar' | null;
		/** This plan's choices are committed and another plan's roll is the one open on the table. */
		committedWithOtherRoll?: boolean;
	}): string {
		const plan = {
			id: 9,
			plan_type: 'spread_rumors',
			status: 'resolving',
			preparer_id: 1,
			target_asset_id: 20,
			preparation_notes: 'a rumor',
			resolution_data: JSON.stringify({
				spread_rumors: { pre_roll_done: false },
				...(opts.committedWithOtherRoll ? { choice_submitted: true } : {}),
			}),
		} as never;
		const ctx = {
			gameID: 1,
			currentRow: 5,
			endingMode: null,
			plans: [plan],
			assets: [asset(1, 1, 'Preparer Main', true), asset(20, 2, 'Target', opts.targetIsMainCharacter)],
			players: [
				{ id: 1, display_name: 'ravi' },
				{ id: 2, display_name: 'sol' },
				{ id: 3, display_name: 'mei' },
			] as never,
			rankings: [
				{ id: 1, game_id: 1, category: 'esteem', player_id: 1, rank: 3 },
				{ id: 2, game_id: 1, category: 'esteem', player_id: 2, rank: 2 },
			] as never,
			currentPlayerID: opts.seat,
			focusPlayerID: null,
			isFocusPlayer: false,
			rollActive: false,
			rollOutcome: opts.outcome ?? null,
			activeRoll: (opts.committedWithOtherRoll ? { id: 8, plan_id: 77, outcome: null, difficulty: 2 } : null) as never,
			onRollCreated: () => {},
			onPlansChanged: () => {},
			onPlanPrepared: () => {},
			readOnly: false,
			prepDraft: null,
			emitPrepDraft: () => {},
		} as PlanContext;
		return render(SpreadRumorsPanel, { props: { ctx, plan, mode: 'resolve' } }).body;
	}

	it("does not come back when another plan's roll opens after this plan's dice have landed", () => {
		expect(pieceIn(renderPreRoll({ seat: 3, targetIsMainCharacter: true, committedWithOtherRoll: true }))).toBeNull();
	});

	it("about a main character: the OWNER's esteem from the hard end, for the preparer and for everyone else", () => {
		for (const seat of [1, 2, 3]) {
			expect(pieceIn(renderPreRoll({ seat, targetIsMainCharacter: true }))).toMatchObject({
				value: 4,
				base: 4,
				from: 'hard',
				track: 'esteem',
				rank: 2,
				rankPlayer: 2,
				pushes: [],
			});
		}
	});

	it("about any other asset: the PREPARER's own esteem rank from the easy end, though sol owns it", () => {
		for (const seat of [1, 3]) {
			expect(pieceIn(renderPreRoll({ seat, targetIsMainCharacter: false }))).toMatchObject({
				value: 3,
				base: 3,
				from: 'easy',
				track: 'esteem',
				rank: 3,
				rankPlayer: 1,
				pushes: [],
			});
		}
	});

	it('is gone once the dice have landed', () => {
		expect(pieceIn(renderPreRoll({ seat: 3, targetIsMainCharacter: true, outcome: 'make' }))).toBeNull();
	});
});

// The names in the options' wording (the picker, the "What can happen?" tab, the take's consent
// screen) used to be built into strings, so they came out plain. They are slots now, drawn by
// <SlotText>: a player in their colour, an asset italic.
describe('SpreadRumorsPanel names in its option wording', () => {
	const words = (html: string) =>
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');
	const playerSpan = (name: string) =>
		new RegExp(
			`<span class="player-name"[^>]*--player-name-color: #[0-9A-Fa-f]{6}[^>]*>(?:<!--[^>]*-->)*${name}(?:<!--[^>]*-->)*</span>`,
		);
	const assetSpan = (name: string) =>
		new RegExp(`<em class="asset-name"[^>]*>(?:<!--[^>]*-->)*${name}(?:<!--[^>]*-->)*</em>`);

	it("the picker draws the preparer in their colour and the main character italic, as the counter-rumor's author", () => {
		const html = renderZeroPick(false);
		expect(html).toMatch(playerSpan('ravi'));
		expect(html).toMatch(assetSpan('Preparer Main'));
		expect(words(html)).toContain('Break Preparer Main — tear one of its marginalia');
		expect(words(html)).toContain('Take an asset from ravi — they must consent');
		// No slot token reaches the screen, and the buttons' accessible names stay plain words.
		expect(html).not.toMatch(/\{[pa]\d+\}/);
		expect(html).toContain('aria-label="Fewer Break Preparer Main — tear one of its marginalia"');
	});

	it('someone waiting on a take sees the victim in their colour and the asset italic', () => {
		const html = renderAsPreparer(2);
		expect(html).toMatch(playerSpan('ravi'));
		expect(html).toMatch(assetSpan('Preparer Artifact'));
		expect(words(html)).toContain('Asking ravi to give up Preparer Artifact.');
	});

	it("the victim's consent line names the asker in their colour, inside its note", () => {
		const html = renderAsPreparer(1, ['take_asset']);
		expect(words(html)).toContain('If you disagree, sol picks again.');
		expect(html).toMatch(playerSpan('sol'));
	});
});
