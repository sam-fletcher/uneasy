import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import SceneSetupForm from './SceneSetupForm.svelte';
import { usesClass, compoundOnly, styleOf, winning, type El } from './shared/cssTestKit';
import type { Asset, Player, SceneSetupDraft } from '#lib/api/index.js';

/*
 * Someone else's pick (DECISIONS, 2026-11-29), as the scene setup and the plan
 * grid draw it for a watcher:
 *   - every pick the watcher didn't make is THEIRS, never SELECTED: no chip,
 *     card or field a watcher sees carries the selected class;
 *   - a typed place or time is a pick: it wears the selected border once it
 *     holds text, and a watcher's copy wears the grey one; an empty field wears
 *     neither.
 * Rendered through svelte/server (no jsdom), so the classes are what the
 * component emits and the stylesheet is read through the cascade.
 */

const SCENE_SOURCE = readFileSync(join(__dirname, 'SceneSetupForm.svelte'), 'utf8');
const SCENE_CSS = compoundOnly(styleOf(SCENE_SOURCE));
const GOLD = 'var(--color-you)';
const GREY = 'var(--color-theirs)';

const player = (id: number, display_name: string, seat_order: number) =>
	({ id, display_name, seat_order, token_color: null }) as unknown as Player;
const players = [player(1, 'ravi', 1), player(2, 'sol', 2)];

const asset = (id: number, name: string, asset_type: string, owner_id: number, is_main_character = false) =>
	({
		id,
		name,
		asset_type,
		owner_id,
		is_main_character,
		is_destroyed: false,
		is_leveraged: false,
		marginalia: [],
		secret_count: 0,
	}) as unknown as Asset;

const assets = [
	asset(1, 'Ravi Holdfast', 'holding', 1),
	asset(2, 'Sol Keep', 'holding', 2),
	asset(3, 'Ravi Main', 'peer', 1, true),
	asset(4, 'Captain Vell', 'peer', 1),
	asset(5, 'Brother Ansel', 'peer', 2),
];

const draft = (over: Partial<SceneSetupDraft> = {}): SceneSetupDraft => ({
	player_id: 1,
	holding_id: null,
	custom_location: '',
	time_elapsed: '',
	time_note: '',
	present_peer_ids: [],
	idea: [],
	idea_asset: '',
	idea_asset_id: 0,
	idea_player_id: 0,
	idea_reroll: false,
	situation: '',
	...over,
});

function draw(over: Record<string, unknown> = {}): string {
	return render(SceneSetupForm, {
		props: {
			gameID: 1,
			assets,
			players,
			currentPlayerID: 1,
			onSceneStarted: () => {},
			...over,
		},
	}).body;
}

/** The opening tag of every element of one kind, whole. */
const tags = (html: string, tag: string) => html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
const classAttr = (tag: string) => tag.match(/class="([^"]*)"/)?.[1] ?? '';

describe('scene setup, as a watcher: every pick is theirs, never selected', () => {
	const watched = () =>
		draw({
			readOnly: true,
			draft: draft({ holding_id: 1, time_elapsed: 'days', present_peer_ids: [4] }),
		});

	it('no control a watcher sees carries the selected class', () => {
		expect(watched()).not.toMatch(/class="[^"]*\bselected\b/);
	});

	it('the picked chip, the picked holding, the picked peer and the always-present card are theirs', () => {
		const html = watched();
		const daysChip = tags(html, 'button').find(
			(t) => t.includes('aria-pressed="true"') && classAttr(t).includes('chip'),
		);
		expect(daysChip, 'a pressed chip').toBeDefined();
		expect(classAttr(daysChip!)).toMatch(/\btheirs\b/);
		// Cards: the holding (1), the always-present main character, the peer (4).
		const theirCards = tags(html, 'div').filter((t) => /class="card\b[^"]*\btheirs\b/.test(t));
		expect(theirCards).toHaveLength(3);
	});

	it('a typed place and a typed time the watcher sees are theirs', () => {
		const html = draw({
			readOnly: true,
			draft: draft({ custom_location: 'The Orangery', time_note: 'Past midnight' }),
		});
		const place = tags(html, 'input').find((t) => t.includes('placeholder="Another location"'))!;
		const time = tags(html, 'input').find((t) => t.includes('placeholder="Another time"'))!;
		expect(classAttr(place)).toMatch(/\btheirs\b/);
		expect(classAttr(time)).toMatch(/\btheirs\b/);
		expect(classAttr(place)).not.toMatch(/\bselected\b/);
	});

	it('an empty typed field, for a watcher who has seen no text, is neither', () => {
		const html = draw({ readOnly: true, draft: draft() });
		for (const t of tags(html, 'input')) {
			expect(classAttr(t)).not.toMatch(/\b(selected|theirs)\b/);
		}
	});
});

describe('scene setup, as the focus player: a typed answer wears the selected border', () => {
	it('the place and time fields take the selected class once they hold text, and only then', () => {
		// The focus player's own fields are live; typing is not reachable in a
		// render, so the rule is read from the source: the class follows the text
		// and is gold for the viewer, never theirs.
		expect(SCENE_SOURCE).toContain('selected: displayHasLocationText && !readOnly');
		expect(SCENE_SOURCE).toContain('selected: displayHasTimeText && !readOnly');
		expect(SCENE_SOURCE).toContain('theirs: displayHasLocationText && readOnly');
		expect(SCENE_SOURCE).toContain('theirs: displayHasTimeText && readOnly');
	});

	it('the selected field draws the 2px bright gold frame; the theirs field draws the grey one', () => {
		const typed: El = { classes: ['selected'], attrs: { type: 'text' } };
		expect(winning(SCENE_CSS, 'border-color', typed)).toBe(GOLD);
		expect(winning(SCENE_CSS, 'box-shadow', typed)).toBe(`inset 0 0 0 1px ${GOLD}`);
		// A watcher's typed field is disabled, so the grey rule has to win over the
		// disabled border, which comes earlier in the file.
		const theirs: El = { classes: ['theirs'], attrs: { type: 'text' }, pseudos: ['disabled'] };
		expect(winning(SCENE_CSS, 'border-color', theirs)).toBe(GREY);
		expect(winning(SCENE_CSS, 'box-shadow', theirs)).toBe(`inset 0 0 0 1px ${GREY}`);
	});

	it('an empty field has no selected frame: only its focus ring', () => {
		const empty: El = { classes: [], attrs: { type: 'text' } };
		expect(winning(SCENE_CSS, 'border-color', empty)).not.toBe(GOLD);
	});
});

describe("the preparation rows' watcher mirror", () => {
	const PLAN_PANEL = readFileSync(join(__dirname, 'PlanPanel.svelte'), 'utf8');
	const PLAN_ROW = readFileSync(join(__dirname, 'plans', 'PlanRow.svelte'), 'utf8');

	it('has no frame or tick of its own on a row: opening is the pick, so there is nothing to grey', () => {
		// The plan grid's own grey mirror (a theirs card) went with the cards: the
		// owner's ruling for the twelve rows is no tick and no frame, and the only
		// picks left to grey are the ones inside the form, which use the shared chip
		// and asset card states tested above.
		expect(PLAN_ROW).not.toContain('theirs');
		expect(PLAN_ROW).not.toContain('ToneMark tone="success"');
		expect(usesClass(PLAN_PANEL, 'theirs')).toBe(false);
		expect(usesClass(PLAN_PANEL, 'selected')).toBe(false);
		expect(PLAN_PANEL).not.toContain('mirrored');
	});

	it("a watcher's copy of the open form is the read-only mirror of the focus player's", () => {
		expect(PLAN_PANEL).toContain('readOnly: !isFocusPlayer');
		// The focus player's row gets their context; a watcher's own row the same one, blank.
		expect(PLAN_PANEL).toContain('<PrepForm ctx={displaySelectedPlanType === pt ? ctx : blankCtx} />');
		expect(PLAN_PANEL).toContain('({ ...ctx, prepDraft: null })');
	});
});
