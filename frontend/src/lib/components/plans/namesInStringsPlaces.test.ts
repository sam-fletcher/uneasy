import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import type { Asset, Player } from '#lib/api/index.js';
import { interferenceLine } from '#lib/plans/interference.js';
import { playerSlot } from '#lib/slotText.js';
import AssetCardSelectable from '../AssetCardSelectable.svelte';
import OptionCard from '#lib/components/shared/OptionCard.svelte';
import OwnerLine from '#lib/components/shared/OwnerLine.svelte';
import SlotText from '#lib/components/shared/SlotText.svelte';
import TakeStepTitle from '../phases/prologue/TakeStepTitle.svelte';
import ExchangeCourtiersPanel from './ExchangeCourtiersPanel.svelte';
import ProposeDecreePanel from './ProposeDecreePanel.svelte';
import SeekAnswersPanel from './SeekAnswersPanel.svelte';
import SpreadPropagandaPanel from './SpreadPropagandaPanel.svelte';
import ReAimPlanCard from './ReAimPlanCard.svelte';
import NewcomerMarHint from './NewcomerMarHint.svelte';
import SurrenderClaims from './war/SurrenderClaims.svelte';
import WarBand from './war/WarBand.svelte';
import SecretsWeKeep from './liaise/SecretsWeKeep.svelte';
import { liaiseSeats, clStateOf } from './liaise/shared';
import { PLAYERS, SEAT, withDemand, type Seat, screenOf } from './standInFixture';
import type { PlanContext } from './types';

// One render test for each place a name used to be built into a string and now goes through
// <PlayerName> / <AssetName>: the name must come out as its own span (`.player-name`, in the
// player's colour; `.asset-name`, italic), with the words around it unchanged. The shapes
// themselves are in namesInStrings.test.ts; this is the callers.

// Whitespace collapses to one space, as the browser draws it: Prettier wraps a long line of markup text
// wherever it likes, so a pattern must not depend on where.
const clean = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
const words = (html: string) =>
	clean(html)
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
/** A name drawn by <PlayerName>, then the text that must follow it directly. */
const named = (name: string, after = '') => new RegExp(`<span class="player-name"[^>]*>${name}</span>${after}`);

const player = (id: number, name: string) => ({ id, display_name: name, token_color: null, seat_order: id }) as Player;
const ravi = player(1, 'ravi');
const sol = player(2, 'sol');
const mei = player(3, 'mei');
const players = [ravi, sol, mei];

const asset = (id: number, owner: number, name: string, over: Partial<Asset> = {}): Asset =>
	({
		id,
		game_id: 1,
		owner_id: owner,
		creator_id: owner,
		asset_type: 'peer',
		name,
		is_main_character: false,
		is_leveraged: false,
		is_destroyed: false,
		created_at: '',
		destroyed_at: null,
		linked_card_suit: null,
		linked_card_value: null,
		marginalia: [],
		secret_count: 0,
		...over,
	}) as Asset;

function ctxFor(plan: object, currentPlayerID: number, extra: Partial<PlanContext> = {}): PlanContext {
	return {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan] as never,
		assets: [],
		players: players as never,
		rankings: [],
		currentPlayerID,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: null,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
		...extra,
	} as PlanContext;
}
const panel = (component: Component<any>, plan: object, ctx: PlanContext) =>
	render(component, {
		context: screenOf(ctx.currentPlayerID, ctx.copy),
		props: { ctx, plan: plan as never, mode: 'resolve' },
	}).body;

describe('the Prologue claim modal: a take step names its holder', () => {
	it('draws "<holder>\'s artifact" with the holder in their colour', () => {
		const out = render(TakeStepTitle, { props: { holder: sol, type: 'Artifact', title: 'Your new artifact' } }).body;
		expect(clean(out)).toMatch(named('sol', "'s Artifact"));
		expect(words(out)).toBe("sol's Artifact");
	});

	it('falls back to the string title when there is no holder to name', () => {
		const out = render(TakeStepTitle, { props: { holder: null, type: 'Artifact', title: 'Your new artifact' } }).body;
		expect(words(out)).toBe('Your new artifact');
		expect(out).not.toContain('player-name');
	});
});

describe('Shake-Up: the spend card and the target picker say whose asset it is', () => {
	it('OwnerLine draws "Owned by <owner>", the owner in their colour', () => {
		const out = render(OwnerLine, { props: { players, id: 2 } }).body;
		expect(clean(out)).toMatch(new RegExp('^Owned by ' + named('sol').source));
	});

	it('the spend card shows it under the asset name', () => {
		const out = render(AssetCardSelectable, {
			props: { asset: asset(7, 2, 'Dame Orr'), ownerColor: '#8AD00B', ownerNote: noteSnippet },
		}).body;
		expect(clean(out)).toMatch(/owner-label[^>]*>[\s\S]*?<span class="player-name"/);
	});
});

import { createRawSnippet } from 'svelte';
const noteSnippet = createRawSnippet(() => ({
	render: () => '<span>Owned by <span class="player-name" style="--player-name-color: #8AD00B;">sol</span></span>',
}));

describe("a card that can't be picked is faint throughout, its owner line included", () => {
	it('a disabled card carries .disabled, and the owner line inside it holds a name that follows it', () => {
		const out = clean(
			render(AssetCardSelectable, {
				props: { asset: asset(7, 2, 'Dame Orr'), ownerColor: '#8AD00B', ownerNote: noteSnippet, disabled: true },
			}).body,
		);
		// The name sits inside .owner-label inside .card.disabled: the selector inlineText.css fades.
		expect(out).toMatch(/<div class="card[^"]*\bdisabled\b[\s\S]*owner-label[^>]*>[\s\S]*player-name/);
	});

	it("and inlineText.css turns that name to the card's faint colour", async () => {
		const { readFileSync } = await import('node:fs');
		const { join } = await import('node:path');
		const css = readFileSync(join(__dirname, '..', 'shared', 'inlineText.css'), 'utf8');
		expect(css).toMatch(/\.card\.disabled \.owner-label \.player-name[\s\S]*?\{\s*color:\s*inherit/);
		const card = readFileSync(join(__dirname, '..', 'AssetCardSelectable.svelte'), 'utf8');
		expect(card).toMatch(/\.card\.disabled \.owner-label[^{]*\{\s*color: var\(--color-text-faint\)/);
	});
});

describe("a name inside a control takes the control's colour: the name is inside it", () => {
	it("an option card's title holds the name inside the card's own button", () => {
		const title = createRawSnippet(() => ({
			render: () => '<span>Defer — counter <span class="player-name">sol</span></span>',
		}));
		const out = clean(render(OptionCard, { props: { title } }).body);
		expect(out).toMatch(/<button[^>]*class="option-card"[\s\S]*option-title[\s\S]*player-name[\s\S]*<\/button>/);
	});

	it("the war band is one button, and the war's name sits inside it", () => {
		const plan = {
			id: 9,
			plan_type: 'make_war',
			preparer_id: 1,
			status: 'resolved',
			row_number: 4,
			resolution_data: JSON.stringify({ make_war: { enemy_player_ids: [2] } }),
		} as never;
		const out = clean(render(WarBand, { props: { plan, players, onOpen: () => {} } }).body);
		expect(out).toMatch(/<button[^>]*class="war-band[^"]*"[\s\S]*war-band-name[\s\S]*player-name[\s\S]*<\/button>/);
		expect(out).toMatch(named('ravi'));
		expect(out).toMatch(named('sol'));
	});
});

describe('Make Introductions: the broken arrival hint names the preparer', () => {
	it('draws the preparer in colour for a broken arrival, and no name for the other fate', () => {
		const broken = render(NewcomerMarHint, { props: { outcome: 'broken_arrival', players, preparerID: 1 } }).body;
		expect(clean(broken)).toMatch(named('ravi', ' thought they were'));
		const other = render(NewcomerMarHint, { props: { outcome: 'other_retinue', players, preparerID: 1 } }).body;
		expect(other).not.toContain('player-name');
	});
});

describe("Re-Aim: a Make Demands plan card names the plan's preparer", () => {
	it('draws "<preparer>\'s Seek Answers" with the preparer in colour, and keeps the note under it', () => {
		const plan = { id: 3, plan_type: 'seek_answers', preparer_id: 2, preparation_notes: 'Why?' } as never;
		const out = render(ReAimPlanCard, { props: { plan, players, picked: false, onPick: () => {} } }).body;
		expect(clean(out)).toMatch(named('sol', "'s Seek Answers"));
		expect(words(out)).toContain('“Why?”');
	});
});

describe('Propose Decree: the addendum note names who enacts the law', () => {
	it('tells the signatory the preparer enacts it next, the preparer in colour', () => {
		const plan = {
			id: 9,
			plan_type: 'propose_decree',
			status: 'resolving',
			preparer_id: 1,
			preparation_notes: 'No armies.',
			resolution_data: JSON.stringify({
				propose_decree: {
					signatory_id: 2,
					signatory_player_ids: [1, 2],
					debate_started: true,
					law_text: 'No armies.',
					outcome: 'make',
				},
			}),
		};
		const body = panel(
			ProposeDecreePanel,
			plan,
			ctxFor(plan, 2, {
				rollOutcome: 'make',
				activeRoll: { id: 4, plan_id: 9, status: 'resolved' } as never,
			}),
		);
		expect(clean(body)).toMatch(
			new RegExp('role="note">This places the addendum\\. ' + named('ravi', ' enacts the law next\\.').source),
		);
	});
});

describe('Exchange Courtiers: what accepting does names who receives which peer', () => {
	const plan = {
		id: 9,
		plan_type: 'exchange_courtiers',
		status: 'resolving',
		preparer_id: SEAT.preparer,
		target_player_id: SEAT.other,
		target_asset_id: 31,
		preparation_notes: 'x',
		resolution_data: JSON.stringify({ exchange_courtiers: { fair_trade_asset_id: 32 } }),
	};
	const assets = [asset(31, SEAT.other, 'Lord Vane'), asset(32, SEAT.preparer, 'Dame Orr')];
	const draw = (seat: Seat) =>
		clean(
			panel(
				ExchangeCourtiersPanel,
				plan,
				ctxFor(plan, seat, {
					players: PLAYERS as never,
					plans: [plan, ...withDemand(9)] as never,
					assets: assets as never,
				}),
			),
		);
	// "Lord Vane goes to <keeper> and Dame Orr goes to <target>, and …": mel keeps the assets, kit is the target.
	const CLAUSE =
		/<em class="asset-name">Lord Vane<\/em> goes to <span class="player-name"[^>]*>mel<\/span> and <em class="asset-name">Dame Orr<\/em> goes to <span class="player-name"[^>]*>kit<\/span>, and Exchange Courtiers/;

	it("the note under the preparer's Accept button names the keep-assets winner and the target, and both peers", () => {
		const note = draw(SEAT.preparer).match(/<p class="ends-note[^>]*>[\s\S]*?<\/p>/)?.[0] ?? '';
		expect(note).toMatch(CLAUSE);
	});
});

describe("Seek Answers: the mar penalty's empty picker names whose resources are meant", () => {
	it('tells a watcher "None of <preparer>\'s resources can be broken", the preparer in colour', () => {
		const plan = {
			id: 9,
			plan_type: 'seek_answers',
			status: 'resolving',
			preparer_id: 1,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				seek_answers: { pre_roll_done: true, mar_self_flaws_required: 2 },
				make_mar_choices: [],
				choice_submitted: true,
			}),
		};
		const body = panel(
			SeekAnswersPanel,
			plan,
			ctxFor(plan, 2, {
				rollOutcome: 'mar',
				activeRoll: { id: 4, plan_id: 9, status: 'resolved', difficulty: 3, result: 1 } as never,
			}),
		);
		expect(clean(body)).toMatch(new RegExp('None of ' + named('ravi', "'s resources can be broken").source));
	});
});

describe('Spread Propaganda: whoHas and the interferer tally name their players', () => {
	it('a watcher\'s empty peer picker reads "<preparer> has no peers to give", the preparer in colour', () => {
		const plan = {
			id: 9,
			plan_type: 'spread_propaganda',
			status: 'resolving',
			preparer_id: 1,
			preparation_notes: 'x',
			resolution_data: JSON.stringify({
				spread_propaganda: { pre_roll_done: true },
				make_mar_choices: [{ option: 'give_peer', player_id: 1 }],
				choice_submitted: true,
			}),
		};
		const body = panel(
			SpreadPropagandaPanel,
			plan,
			ctxFor(plan, 2, {
				rollOutcome: 'mar',
				activeRoll: { id: 4, plan_id: 9, status: 'resolved' } as never,
			}),
		);
		expect(clean(body)).toMatch(named('ravi', "'s retinue has no peers to give"));
	});

	it('the interferer tally, built with playerSlot, comes out as coloured names', () => {
		const line = interferenceLine(
			[
				{ playerID: 2, dice: 2, esteemRank: 1 },
				{ playerID: 3, dice: 1, esteemRank: 2 },
			],
			playerSlot,
		);
		const out = render(SlotText, { props: { text: line, players } }).body;
		expect(clean(out)).toMatch(named('sol', ', with 2 dice'));
		expect(clean(out)).toMatch(named('mei', ', with 1 die'));
		expect(words(out)).toBe('Top interferer: sol, with 2 dice. Also interfered: mei, with 1 die.');
	});
});

describe("Spoils of war: the claim's label names the surrendered player", () => {
	it('draws "<player> surrendered. Pick one of their assets to take" with the player in colour', () => {
		const out = render(SurrenderClaims, {
			props: {
				claims: [{ id: 1, surrendered_id: 2 }] as never,
				planID: 9,
				players,
				assets: [],
				onChanged: () => {},
				onRefused: () => {},
				setError: () => {},
			},
		}).body;
		expect(clean(out)).toMatch(named('sol', ' surrendered\\. Pick one of their assets to take'));
	});
});

describe('Secrets We Keep: a stand-in is told whose assets, and whose secret, in colour', () => {
	function keep(seat: Seat) {
		const plan = {
			id: 9,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: SEAT.preparer,
			resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'secrets_we_keep' } }),
		} as never;
		const ctx = ctxFor(plan, seat, { players: PLAYERS as never, plans: [plan, ...withDemand(9)] as never, assets: [] });
		const seats = liaiseSeats(ctx, plan, clStateOf(plan));
		return clean(
			render(SecretsWeKeep, { context: screenOf(ctx.currentPlayerID, ctx.copy), props: { ctx, plan, seats } }).body,
		);
	}

	/** The same screen when the seat the viewer fills has an asset to pick, so the form (and
	 *  its privacy line) is drawn. */
	function keepWithAsset(seat: Seat) {
		const plan = {
			id: 9,
			plan_type: 'clandestinely_liaise',
			status: 'resolving',
			preparer_id: SEAT.preparer,
			resolution_data: JSON.stringify({ liaise: { partner_id: SEAT.other, phase: 'secrets_we_keep' } }),
		} as never;
		const owned = (id: number, owner_id: number) => ({
			id,
			name: `Asset ${id}`,
			owner_id,
			asset_type: 'peer',
			is_destroyed: false,
			is_main_character: false,
			is_leveraged: false,
			secret_count: 0,
			marginalia: [{ id: id * 10, asset_id: id, position: 1, text: 'a note', is_torn: false }],
		});
		const ctx = ctxFor(plan, seat, {
			players: PLAYERS as never,
			plans: [plan, ...withDemand(9)] as never,
			assets: [owned(1, SEAT.preparer), owned(2, SEAT.other)] as never,
		});
		const seats = liaiseSeats(ctx, plan, clStateOf(plan));
		return clean(
			render(SecretsWeKeep, { context: screenOf(ctx.currentPlayerID, ctx.copy), props: { ctx, plan, seats } }).body,
		);
	}

	it("the stand-in reads that none of <preparer>'s assets can bear it, the preparer in colour", () => {
		expect(keep(SEAT.standIn)).toMatch(named('ravi', "'s assets can bear the secret"));
	});

	it('a seat filling its own side reads "your assets" and no name', () => {
		const out = keep(SEAT.other);
		expect(words(out)).toContain('None of your assets can bear the secret');
	});

	// A stand-in's keep-secret is their own choice, so they and the preparer can both
	// read it (owner, 2026-12-06, principle 9). The line used to say only the preparer could.
	it('tells the stand-in that they and the preparer can both read the secret', () => {
		const out = keepWithAsset(SEAT.standIn);
		expect(words(out)).toContain('Only you and');
		expect(out).toMatch(named('ravi', ' can read it, unless someone looks at, takes or breaks this asset'));
		expect(words(out)).not.toContain('Only ravi can read it');
	});

	it('tells a seat writing its own secret that only they can read it', () => {
		expect(words(keepWithAsset(SEAT.other))).toContain('Only you can read it, unless someone');
	});
});
