import { describe, expect, it } from 'vitest';
import { screenOf } from './standInFixture';
import { render } from 'svelte/server';
import SpreadRumorsPanel from './SpreadRumorsPanel.svelte';
import type { PlanContext } from './types';
import { hideSourceSendText } from './rumors/shared';

// The "Hide the source" step, after the choices are committed. Each hide is a text box
// pre-filled with the sentence the server writes when it is left alone, and a hint says the
// source may be split between assets while two or more hides remain. A watcher's copy draws
// the box empty, and only the actor gets one at all.

const PREPARER = 1;
const SOL = 2;

const asset = (id: number, owner_id: number, name: string, is_main_character = false) =>
	({ id, owner_id, name, is_main_character, is_destroyed: false, is_leveraged: false, marginalia: [] }) as never;

const RUMOR = 'A debt was never paid.';
const COUNTER = 'The Duke hides a bastard.';

function renderHide(opts: {
	hides?: number;
	mar?: boolean;
	currentPlayerID?: number;
	/** A resolved Make Demands that hands the perform-steps to SOL: SOL stands in for the preparer. */
	standIn?: boolean;
	copy?: boolean;
}): string {
	const hides = opts.hides ?? 2;
	const mar = opts.mar ?? false;
	const resolution = {
		spread_rumors: {
			pre_roll_done: true,
			rumor_text: RUMOR,
			...(mar ? { counter_rumor_text: COUNTER } : {}),
			hide_source_done: 0,
		},
		make_mar_choices: Array.from({ length: hides }, () => ({ option: 'hide_source' })),
	};
	const plan = {
		id: 9,
		plan_type: 'spread_rumors',
		status: 'resolving',
		preparer_id: PREPARER,
		target_asset_id: 20,
		preparation_notes: 'x',
		resolution_data: JSON.stringify(resolution),
	} as never;
	const demand = {
		id: 30,
		plan_type: 'make_demands',
		status: 'resolved',
		result: 'make',
		targeted_plan_id: 9,
		preparer_id: SOL,
		resolution_data: JSON.stringify({
			make_demands: { draft_choices: [{ option: 'perform_steps', player_id: SOL }] },
		}),
	} as never;
	const plans = opts.standIn ? [plan, demand] : [plan];
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans,
		assets: [
			asset(1, PREPARER, 'Preparer Main', true),
			asset(3, PREPARER, 'Preparer Artifact'),
			asset(20, SOL, 'Target Artifact'),
			asset(21, SOL, 'Second Artifact'),
		],
		players: [
			{ id: PREPARER, display_name: 'ravi' },
			{ id: SOL, display_name: 'sol' },
		] as never,
		rankings: [],
		currentPlayerID: opts.currentPlayerID ?? PREPARER,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: mar ? 'mar' : 'make',
		activeRoll: { id: 4, plan_id: 9, status: 'resolved' } as never,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
		copy: opts.copy ?? false,
	} as PlanContext;
	return render(SpreadRumorsPanel, {
		context: screenOf(ctx.currentPlayerID, ctx.copy),
		props: { ctx, plan, mode: 'resolve' },
	}).body;
}

/** The markup's text with the tags dropped and whitespace collapsed, as a browser shows it. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

/** What the hide-source box holds: its textarea's content, nothing else on the screen. */
const boxOf = (html: string) => /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? null;

describe('Spread Rumors hide the source: the box for the actor', () => {
	it('is pre-filled with the sentence the server writes for the preparer’s own source', () => {
		expect(boxOf(renderHide({}))).toBe(`You were the source of the rumor: “${RUMOR}”`);
	});

	it('is pre-filled with the counter-rumor on a mar, for the target asset’s owner', () => {
		expect(boxOf(renderHide({ mar: true, currentPlayerID: SOL }))).toBe(
			`You were the source of the rumor: “${COUNTER}”`,
		);
	});

	it('names the preparer in the pre-fill when a Make Demands winner stands in for them', () => {
		expect(boxOf(renderHide({ standIn: true, currentPlayerID: SOL }))).toBe(
			`ravi was the source of the rumor: “${RUMOR}”`,
		);
	});

	it('is not drawn for a player who is not the actor', () => {
		// SOL is the target asset's owner, but on a make the preparer drives the hide.
		expect(renderHide({ currentPlayerID: SOL })).not.toContain('<textarea');
	});
});

describe('Spread Rumors hide the source: the split hint', () => {
	it('shows while two or more hides remain', () => {
		expect(textOf(renderHide({ hides: 2 }))).toContain(
			'You can split the source between your assets, a piece under each.',
		);
	});

	it('names the preparer’s assets for a stand-in', () => {
		expect(textOf(renderHide({ hides: 2, standIn: true, currentPlayerID: SOL }))).toContain(
			"You can split the source between ravi's assets, a piece under each.",
		);
	});

	it('is gone for the last hide', () => {
		expect(textOf(renderHide({ hides: 1 }))).not.toContain('You can split the source');
	});
});

// Owner ruling, 2026-12-06: the box carries the retinue's who-can-read line, because splitting
// the source only works if players know each piece is found by taking or breaking its asset.
describe('Spread Rumors hide the source: who can read the secret', () => {
	const PLAIN = 'Only you can read it. Whoever takes or breaks this asset learns it.';

	it('tells the actor on a make that only they can read it', () => {
		expect(textOf(renderHide({ hides: 2 }))).toContain(PLAIN);
	});

	it('tells the actor on a mar the same', () => {
		expect(textOf(renderHide({ hides: 2, mar: true, currentPlayerID: SOL }))).toContain(PLAIN);
	});

	it('names the preparer for a Make Demands winner standing in for them', () => {
		expect(textOf(renderHide({ hides: 2, standIn: true, currentPlayerID: SOL }))).toContain(
			'Only you and ravi can read it. Whoever takes or breaks this asset learns it.',
		);
	});

	it('sits under the box and above the split hint', () => {
		const text = textOf(renderHide({ hides: 2 }));
		expect(text.indexOf(PLAIN)).toBeGreaterThan(text.indexOf('What the Secret says'));
		expect(text.indexOf(PLAIN)).toBeLessThan(text.indexOf('You can split the source'));
	});

	it('is not in a watcher’s copy, where its “you” is the actor’s', () => {
		expect(textOf(renderHide({ copy: true }))).not.toContain('can read it');
	});
});

describe('Spread Rumors hide the source: a watcher’s copy', () => {
	it('draws the box empty and disabled, with no pre-fill and no hint', () => {
		const body = renderHide({ copy: true });
		expect(boxOf(body)).toBe('');
		expect(body).toMatch(/<textarea[^>]*\sdisabled/);
		expect(textOf(body)).not.toContain('You can split the source');
	});
});

describe('Spread Rumors hide the source: what the server is sent', () => {
	const prefill = `You were the source of the rumor: “${RUMOR}”`;

	it('sends nothing while the box still holds the pre-fill, so the server writes its own sentence', () => {
		expect(hideSourceSendText(prefill, prefill)).toBe('');
		expect(hideSourceSendText(`  ${prefill}\n`, prefill)).toBe('');
	});

	it('sends the trimmed text once it is edited', () => {
		expect(hideSourceSendText('  The Duke’s debt  ', prefill)).toBe('The Duke’s debt');
	});
});
