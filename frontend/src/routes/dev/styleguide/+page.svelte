<!--
  /dev/styleguide — every token and shared piece of the visual language, in
  each state, drawn by the REAL components and recipes the app uses.

  Nothing here is a copy. The marks, chips, rows, notices and sheets are
  imported from lib/components; the buttons and status words use the shared
  stylesheets; every token value and contrast ratio is measured from the
  browser at render time (see `onMount`). So when a token in app.css is
  retuned, or a component changes, this page changes with it, and a piece that
  only looks right in a screenshot gets caught here.

  It ships to the live site (the route is part of the static build) but
  nothing in the app links to it, and it tells crawlers to stay away. It holds
  no game data and no rule text: the names and sentences are placeholders.

  Hover and focus can't be frozen in a still image, so they're described under
  each recipe; tab through the page, or hover, to see them for real.
  docs/STYLE_GUIDE.md is the written companion.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/doneButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/marginaliaTile.css';
	import '#lib/components/shared/cardLines.css';
	import '#lib/components/plans/planPanel.css';
	import { onMount } from 'svelte';
	import type { Asset, Plan, Player, WarStateResponse } from '#lib/api/index.js';
	import AssetCardSelectable from '#lib/components/AssetCardSelectable.svelte';
	import CharCounter from '#lib/components/CharCounter.svelte';
	import CrownGlyph from '#lib/components/CrownGlyph.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import BarbuteMark from '#lib/components/shared/BarbuteMark.svelte';
	import Checkbox from '#lib/components/shared/Checkbox.svelte';
	import ChecklistRow from '#lib/components/shared/ChecklistRow.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import ClockMark from '#lib/components/shared/ClockMark.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import CornerMark from '#lib/components/shared/CornerMark.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import Quote from '#lib/components/shared/Quote.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import FloorMark from '#lib/components/shared/FloorMark.svelte';
	import StarMark from '#lib/components/shared/StarMark.svelte';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { stepHeading } from '#lib/table/stepHeading.js';
	import SetPiece from '#lib/components/plans/shared/SetPiece.svelte';
	import QuotedText from '#lib/components/plans/shared/QuotedText.svelte';
	import DieTile from '#lib/components/plans/shared/DieTile.svelte';
	import RevealedFaces from '#lib/components/plans/RevealedFaces.svelte';
	import PlayerChips from '#lib/components/plans/PlayerChips.svelte';
	import WarBand from '#lib/components/plans/war/WarBand.svelte';
	import WarName from '#lib/components/plans/war/WarName.svelte';
	import WarOpening from '#lib/components/plans/war/WarOpening.svelte';
	import WarSheet from '#lib/components/plans/war/WarSheet.svelte';
	import WarStatus from '#lib/components/plans/war/WarStatus.svelte';
	import type { PlanContext } from '#lib/components/plans/types.js';
	import FinishedStep from '#lib/components/plans/shared/FinishedStep.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import TableRoster from '#lib/components/shared/TableRoster.svelte';
	import { playerColor, PLAYER_SLOTS, UNKNOWN_PLAYER_COLOR } from '#lib/players/playerColor.js';
	import { PLAYER_SHAPES } from '#lib/players/playerShape.js';
	import Cell from './Cell.svelte';
	import { contrast, parseRGB, ratioLabel } from './color';
	import Section from './Section.svelte';
	import {
		BORDERS,
		GAPS,
		GOLDS,
		MEANING,
		RADII,
		SURFACES,
		TEXT_DISPLAY,
		TEXT_SHADES,
		TEXT_SIZES,
		TOUCH,
	} from './tokens';

	const SECTIONS: [string, string][] = [
		['type', 'Type'],
		['gaps', 'Gaps'],
		['corners', 'Corners'],
		['surfaces', 'Surfaces'],
		['text', 'Text'],
		['borders', 'Borders'],
		['gold', 'Gold'],
		['meaning', 'Meaning'],
		['players', 'Players'],
		['inline-text', 'Inline text'],
		['marks', 'Marks'],
		['buttons', 'Buttons'],
		['chips', 'Chips'],
		['options', 'Option cards'],
		['checkboxes', 'Checkboxes'],
		['rows', 'Rows'],
		['status', 'Status words'],
		['notices', 'Notices'],
		['sheets', 'Sheets'],
		['pieces', 'Game pieces'],
		['steps', 'Play steps'],
		['war', 'The war band'],
	];

	// ── Measured values ────────────────────────────────────────────────────
	// Filled on mount, from the browser's own resolved styles. Keys are
	// "<property>:<token>" for a single value and "<fg>|<bg>" for a contrast.
	let measured = $state<Record<string, string>>({});
	let ratios = $state<Record<string, string>>({});
	let playerRatios = $state<Record<string, string>>({});

	onMount(() => {
		const probe = document.createElement('div');
		probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;';
		document.body.appendChild(probe);

		const read = (prop: string, token: string): string => {
			probe.style.setProperty(prop, `var(${token})`);
			const value = getComputedStyle(probe).getPropertyValue(prop);
			probe.style.removeProperty(prop);
			return value;
		};
		const colour = (token: string) => parseRGB(read('color', token));

		const out: Record<string, string> = {};
		for (const t of [...TEXT_SIZES, TEXT_DISPLAY]) out[t.name] = read('font-size', t.name);
		for (const t of GAPS) out[t.name] = read('width', t.name);
		out[TOUCH.name] = read('width', TOUCH.name);
		for (const t of RADII) out[t.name] = read('border-top-left-radius', t.name);
		measured = out;

		const surfaces = SURFACES.map((s) => [s.name, colour(s.name)] as const);
		const r: Record<string, string> = {};
		for (const shade of TEXT_SHADES) {
			const fg = colour(shade.name);
			if (!fg) continue;
			for (const [bgName, bg] of surfaces) {
				if (bg) r[`${shade.name}|${bgName}`] = ratioLabel(contrast(fg, bg));
			}
		}
		ratios = r;

		const page = colour('--color-bg');
		const pr: Record<string, string> = {};
		if (page) {
			for (let seat = 1; seat <= PLAYER_SLOTS; seat++) {
				const fg = parseRGB(playerColor({ token_color: null, seat_order: seat }));
				if (fg) pr[String(seat)] = ratioLabel(contrast(fg, page));
			}
		}
		playerRatios = pr;

		probe.remove();
	});

	function radiusWord(value: string | undefined): string {
		if (!value) return '';
		if (value === '50%') return 'circle';
		return parseFloat(value) >= 500 ? 'fully round' : value;
	}

	// ── Placeholder players (no game data) ─────────────────────────────────
	const NAMES = ['Ash', 'Wren', 'otto', 'Mira', 'Tamsin'];
	const players: Player[] = NAMES.map((display_name, i) => ({
		id: i + 1,
		game_id: 1,
		account_id: i + 1,
		display_name,
		joined_at: '2026-01-01T00:00:00Z',
		is_facilitator: false,
		token_color: null,
		seat_order: i + 1,
	}));
	// The step heading, derived the way the table derives it, for each state the who-line has.
	// Ash (id 1) is "you".
	const asWaitees = (ids: number[], stepLabel: string) => ({
		waitees: ids.map((playerID) => ({ kind: 'player' as const, playerID })),
		stepLabel,
	});
	const whoStates: [string, ReturnType<typeof stepHeading>][] = [
		['only you are owed', stepHeading(asWaitees([1], 'aid or interfere'), 1, players)],
		['one other is owed', stepHeading(asWaitees([3], 'the roll'), 1, players)],
		['two others', stepHeading(asWaitees([2, 3], 'the plan’s delay'), 1, players)],
		['you and one other', stepHeading(asWaitees([1, 2], 'the plan’s delay'), 1, players)],
		['more than two others', stepHeading(asWaitees([2, 3, 4, 5], 'aid or interfere'), 1, players)],
		['you and more than two others', stepHeading(asWaitees([1, 2, 3, 4], 'aid or interfere'), 1, players)],
	];
	// Ash is "you"; the game is waiting on you and on Mira.
	const waiting = new Set([1, 4]);

	// Placeholder assets for the game-pieces section: made-up names, no game data.
	function sampleAsset(id: number, over: Partial<Asset>, notes: { text: string; torn?: boolean }[]): Asset {
		return {
			id,
			game_id: 0,
			owner_id: 0,
			creator_id: 0,
			asset_type: 'peer',
			name: 'Sample',
			is_main_character: false,
			is_leveraged: false,
			is_destroyed: false,
			created_at: '',
			destroyed_at: null,
			linked_card_suit: null,
			linked_card_value: null,
			secret_count: 0,
			marginalia: notes.map((n, i) => ({
				id: id * 10 + i,
				asset_id: id,
				position: i + 1,
				text: n.text,
				is_torn: !!n.torn,
				torn_at: null,
				torn_by_id: null,
				title: null,
			})),
			...over,
		};
	}
	const NOTES = [
		{ text: 'Keeps the harbour ledgers.' },
		{ text: 'Owes the crown a ship.' },
		{ text: 'Never seen to run.' },
	];
	const cardPlain = sampleAsset(1, { name: 'Lady Merrow' }, NOTES);
	const cardLeveraged = sampleAsset(2, { name: 'The Old Ledger', asset_type: 'artifact', is_leveraged: true }, NOTES);
	const cardMain = sampleAsset(3, { name: 'Captain Vell', is_main_character: true }, NOTES);
	const cardTorn = sampleAsset(4, { name: 'The Salt Road', asset_type: 'resource' }, [
		NOTES[0],
		{ text: 'A third of it is owed already.', torn: true },
		NOTES[2],
	]);
	const cardAtRisk = sampleAsset(5, { name: 'Wren’s Tower', asset_type: 'holding', owner_id: 1 }, [NOTES[0]]);
	const cardMarginalia = sampleAsset(6, { name: 'Lady Merrow' }, NOTES);
	const cardOwn = sampleAsset(7, { name: 'Sister Agathe', secret_count: 2, owner_id: 1 }, [NOTES[0]]);
	const cardDestroyed = sampleAsset(8, { name: 'Odo Vane', is_destroyed: true, is_leveraged: true }, [
		{ text: 'Gone to ground.', torn: true },
	]);
	let cardPicked = $state(false);
	let notePicked = $state<number | null>(null);

	// A war made of placeholders. The ids are negative so that pressing a button
	// in the specimens can never reach a real plan: the server has no such row.
	const warPlan = (over: Partial<Plan>, enemies: number[]): Plan =>
		({
			id: -1,
			game_id: 0,
			plan_type: 'make_war',
			category: 'power',
			preparer_id: 3,
			target_player_id: null,
			target_asset_id: null,
			row_number: 4,
			row_order: 0,
			prepared_at_row: 1,
			status: 'resolved',
			result: null,
			resolved_at: null,
			preparation_notes: null,
			targeted_plan_id: null,
			finale_bonus: false,
			resolution_data: JSON.stringify({ make_war: { enemy_player_ids: enemies } }),
			...over,
		}) as Plan;
	const warUnderway = warPlan({ preparation_notes: 'The salt road was closed to us.' }, [2]);
	const warPlanned = warPlan({ id: -2, preparer_id: 1, status: 'pending', row_number: 8 }, [2, 4]);
	// otto and Mira are on one side, Wren on the other; Mira joined at row 5.
	const warState = {
		war_id: -1,
		origin_plan_id: -1,
		status: 'active',
		started_at_row: 4,
		ended_at_row: null,
		end_reason: null,
		current_row: 6,
		battle_costs: [],
		outstanding_costs: [],
		waits_on_older_war: false,
		open_proposal: null,
		peace_barred: [],
		open_claims: [],
		join_open: true,
		short_to_join: [],
		next_join_row: 7,
		participants: [
			{ player_id: 3, side: 1, joined_at_row: 4, surrendered_at_row: null },
			{ player_id: 4, side: 1, joined_at_row: 5, surrendered_at_row: null },
			{ player_id: 2, side: 2, joined_at_row: 4, surrendered_at_row: null },
		],
	} as unknown as WarStateResponse;
	// The same war between steps: its cost of battle is paid, so the Join chips are faint.
	const warBetween = { ...warState, join_open: false } as WarStateResponse;
	// What Ash (id 1) pays with when joining.
	const joinerAssets = [
		sampleAsset(11, { name: 'Lady Merrow', owner_id: 1 }, NOTES),
		sampleAsset(12, { name: 'The Old Ledger', asset_type: 'artifact', owner_id: 1 }, NOTES),
	];
	let warSheetOpen = $state(false);

	// ── Live state for the interactive specimens ───────────────────────────
	let choice = $state<'aid' | 'interfere'>('aid');
	let subTab = $state<'events' | 'laws' | 'rumors'>('events');
	let option = $state<'one' | 'two'>('one');
	let ticked = $state({ plain: false, explained: true });
	let pickedPlayer = $state<number | null>(2);
	let sheetOpen = $state(false);
	let sheetChoice = $state<'one' | 'two' | 'out'>('one');
	let counterText = $state('Sixteen chars...');
</script>

<svelte:head>
	<title>Style guide · Uneasy Lies the Head</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="guide">
	<header class="masthead">
		<h1>Style guide</h1>
		<p class="lede">
			Every token and shared piece of the visual language, in each state. The pieces below are the real components the
			app uses, and every number is read from the browser, so this page cannot drift from the app. The written rules are
			in <code>docs/STYLE_GUIDE.md</code>.
		</p>
		<nav aria-label="Sections">
			<ul class="jump">
				{#each SECTIONS as [id, label] (id)}
					<li><a href="#{id}">{label}</a></li>
				{/each}
			</ul>
		</nav>
	</header>

	<!-- ── Tokens ──────────────────────────────────────────────────────── -->

	<Section
		id="type"
		title="Type"
		blurb="Five sizes, each with a job, in rem so the browser's text-size setting still applies. 12px is the smallest anything gets."
	>
		<ul class="token-list">
			{#each TEXT_SIZES as t (t.name)}
				<li class="token">
					<div class="token-head">
						<code>{t.name}</code>
						<span class="value">{measured[t.name] ?? ''}</span>
					</div>
					<span class="sample" style:font-size="var({t.name})">Uneasy lies the head</span>
					<span class="job">{t.job}</span>
				</li>
			{/each}
			<li class="token">
				<div class="token-head">
					<code>{TEXT_DISPLAY.name}</code>
					<span class="value">{measured[TEXT_DISPLAY.name] ?? ''}</span>
				</div>
				<span class="sample display" style:font-size="var({TEXT_DISPLAY.name})">Uneasy</span>
				<span class="job">{TEXT_DISPLAY.job}</span>
			</li>
		</ul>
	</Section>

	<Section
		id="gaps"
		title="Gaps"
		blurb="One set for padding, margin and gap. The steps are far enough apart to tell at a glance, so spacing alone shows what belongs together, which is what lets most boxes go. The last block is the touch floor, which is a size rather than a gap."
	>
		<ul class="token-list">
			{#each GAPS as t (t.name)}
				<li class="token gap">
					<div class="token-head">
						<code>{t.name}</code>
						<span class="value">{measured[t.name] ?? ''}</span>
					</div>
					<span class="bar" style:width="var({t.name})"></span>
				</li>
			{/each}
			<li class="token">
				<div class="token-head">
					<code>{TOUCH.name}</code>
					<span class="value">{measured[TOUCH.name] ?? ''}</span>
				</div>
				<span class="tap-sample" style:width="var({TOUCH.name})" style:height="var({TOUCH.name})"></span>
				<span class="job">{TOUCH.job}</span>
			</li>
		</ul>
	</Section>

	<Section
		id="corners"
		title="Corners"
		blurb="The corner is the first hint at what kind of object something is: near-square for a card, soft for a button, a full pill for a chip."
	>
		<ul class="token-list tiles">
			{#each RADII as t (t.name)}
				<li class="token">
					<div class="token-head">
						<code>{t.name}</code>
						<span class="value">{radiusWord(measured[t.name])}</span>
					</div>
					{#if t.name === '--radius-sheet'}
						<span class="corner-sample" style:border-radius="var({t.name}) var({t.name}) 0 0"></span>
					{:else}
						<span class="corner-sample" style:border-radius="var({t.name})"></span>
					{/if}
					<span class="job">{t.job}</span>
				</li>
			{/each}
		</ul>
	</Section>

	<Section
		id="surfaces"
		title="Surfaces"
		blurb="Three levels, one for each depth a box can reach. Boxes nest at most two deep. A fill says something about a control's state, never about how important a region is."
	>
		<ul class="token-list tiles">
			{#each SURFACES as t (t.name)}
				<li class="token">
					<div class="token-head"><code>{t.name}</code></div>
					<span class="swatch" style:background="var({t.name})"></span>
					<span class="job">{t.job}</span>
				</li>
			{/each}
		</ul>
	</Section>

	<Section
		id="text"
		title="Text"
		blurb="Three parchment shades. Faint is the dimmest any text gets, and it clears 4.5:1 on all three surfaces. Contrast is measured here, live."
	>
		<ul class="token-list">
			{#each TEXT_SHADES as t (t.name)}
				<li class="token">
					<div class="token-head"><code>{t.name}</code></div>
					<span class="sample" style:color="var({t.name})">Uneasy lies the head</span>
					<span class="job">{t.job}</span>
					<span class="ratios">
						{#each SURFACES as s (s.name)}
							<span class="ratio">
								<span class="ratio-dot" style:background="var({s.name})"></span>
								{ratios[`${t.name}|${s.name}`] ?? ''}
							</span>
						{/each}
					</span>
				</li>
			{/each}
		</ul>
		<p class="note">The dots are page, raised and raised twice, in that order.</p>
	</Section>

	<Section
		id="borders"
		title="Borders"
		blurb="Warm borders go on game pieces and neutral ones on controls, each drawn to be seen on a phone. Keep a border for things a player can pick up or press; group everything else with space."
	>
		<ul class="token-list tiles">
			{#each BORDERS as t (t.name)}
				<li class="token">
					<div class="token-head"><code>{t.name}</code></div>
					{#if t.name === '--color-border-piece' || t.name.startsWith('--color-border-control')}
						<span
							class={['box-sample', { piece: t.name === '--color-border-piece' }]}
							style:border="1px solid var({t.name})"
						></span>
					{:else}
						<span class="rule-sample" style:border-top="1px solid var({t.name})"></span>
					{/if}
					<span class="job">{t.job}</span>
				</li>
			{/each}
		</ul>
	</Section>

	<Section
		id="gold"
		title="Gold"
		blurb="Two tiers, two meanings. Deep gold is the game. Bright gold is you, and is kept off headings and off fills."
	>
		<ul class="token-list tiles">
			{#each GOLDS as t (t.name)}
				<li class="token">
					<div class="token-head"><code>{t.name}</code></div>
					<span class="swatch" style:background="var({t.name})"></span>
					<span class="job">{t.job}</span>
				</li>
			{/each}
		</ul>
		<div class="specimens">
			<Cell label="deep gold as a heading">
				<span class="heading-sample">A heading</span>
			</Cell>
			<Cell label="bright gold: what you picked">
				<Chip selected>Picked</Chip>
			</Cell>
			<Cell label="bright gold: the waiting clock on you">
				<ClockMark tone="you" size={24} label="waiting on you" />
			</Cell>
		</div>
	</Section>

	<Section
		id="meaning"
		title="Meaning"
		blurb="Each meaning colour has one meaning and always travels with a word, so colour is never the only signal. Options a player is choosing between wear none of them."
	>
		<ul class="token-list tiles">
			{#each MEANING as t (t.name)}
				<li class="token">
					<div class="token-head"><code>{t.name}</code></div>
					<span class="meaning-sample" style:color="var({t.name})">
						<span class="swatch small" style:background="var({t.name})"></span>
						{t.word}
					</span>
					<span class="job">{t.job}</span>
				</li>
			{/each}
		</ul>
	</Section>

	<Section
		id="players"
		title="Players"
		blurb="Seats are filled in join order and the table's creator is seat 1, so most tables use the first colours. A colour is always paired with a shape wherever it stands for a player and no name is near. Selection is never shown in a player colour."
	>
		<ul class="token-list tiles">
			{#each PLAYER_SHAPES as shape, i (shape.name)}
				<li class="token">
					<div class="token-head">
						<span>Seat {i + 1}</span>
						<span class="value">{playerRatios[String(i + 1)] ?? ''} on the page</span>
					</div>
					<span class="player-sample">
						<PlayerName
							player={{ id: i + 1, display_name: shape.colorName, token_color: null, seat_order: i + 1 }}
							label
							size={24}
						/>
					</span>
					<span class="job">
						{shape.name} · <code>{playerColor({ token_color: null, seat_order: i + 1 })}</code>
					</span>
				</li>
			{/each}
			<li class="token">
				<div class="token-head"><span>No player found</span></div>
				<span class="player-sample" style:color={UNKNOWN_PLAYER_COLOR}>
					<span class="unknown-dot"></span>
					<span>Unknown</span>
				</span>
				<span class="job">a player you can't see or can't find (a hidden source). Never "a quieter player"</span>
			</li>
		</ul>
		<Cell label="Shapes at 12, 16 and 24px (the smallest is 12)">
			{#each PLAYER_SHAPES as _shape, i (i)}
				<span class="size-run">
					<PlayerShape seat={i + 1} size={12} />
					<PlayerShape seat={i + 1} size={16} />
					<PlayerShape seat={i + 1} size={24} />
				</span>
			{/each}
		</Cell>
		<Cell label="The player row: a shape beside every name, a clock on who the game waits on">
			<div class="chip-row">
				{#each players as p (p.id)}
					<Chip compact aria-label={p.display_name}>
						<PlayerName player={p} name={p.id === 1 ? 'You' : p.display_name} label fixed />
						{#if waiting.has(p.id)}
							<ClockMark tone={p.id === 1 ? 'you' : 'other'} />
						{/if}
					</Chip>
				{/each}
			</div>
		</Cell>
	</Section>

	<!-- ── Inline text ─────────────────────────────────────────────────── -->

	<Section
		id="inline-text"
		title="Inline text"
		blurb="Three kinds of inline text, each drawn by one component. A player's name is in their colour wherever it is; an asset's name is italic in the colour around it; a player's own words are quoted and upright. Inside a control, the control's text colour wins. The exceptions table is in the style guide."
	>
		<Cell label="PlayerName in a sentence: colour, no shape. 'You' stays plain">
			<p class="inline-demo">
				<PlayerName player={players[1]} /> asked <PlayerName player={players[2]} />'s peer to leave. You told <PlayerName
					player={players[0]}
				/> no.
			</p>
		</Cell>
		<Cell label="PlayerName as a label: the shape comes first">
			<p class="inline-demo"><PlayerName player={players[1]} label /></p>
		</Cell>
		<Cell label="AssetName: italic, the surrounding colour, never the owner's">
			<p class="inline-demo">
				<PlayerName player={players[1]} /> takes <AssetName name="the Old Keep" /> from <PlayerName
					player={players[2]}
				/>.
			</p>
			<p class="inline-demo muted-text">
				In faint text: <PlayerName player={players[2]} /> holds <AssetName name="Lady Merrow" />.
			</p>
		</Cell>
		<Cell label="Quote: curly marks, upright, never parsed">
			<p class="inline-demo"><Quote text="Whoever holds **the Keep** holds the river." /></p>
		</Cell>
		<Cell label="The filled main button: names take its dark ink">
			<button class="action-btn primary" type="button">
				Give <AssetName name="the Old Keep" /> to <PlayerName player={players[1]} />
			</button>
		</Cell>
		<Cell label="A choice chip: the whole label follows the chip. Selected, then plain">
			<div class="chip-row">
				<Chip selected><span>Break <AssetName name="Lady Merrow" /> for <PlayerName player={players[1]} /></span></Chip>
				<Chip><span>Break <AssetName name="Lady Merrow" /> for <PlayerName player={players[1]} /></span></Chip>
			</div>
		</Cell>
		<Cell label="A player chip keeps the player's colour; a disabled chip is faint throughout">
			<div class="chip-row">
				<PlayerChips {players} isActive={(p) => p.id === 2} onSelect={() => {}} isDisabled={(p) => p.id === 3} />
			</div>
		</Cell>
		<Cell label="A warning: the names keep their colour">
			<Notice tone="warning">
				<PlayerName player={players[1]} /> is one tear from losing <AssetName name="the Old Keep" />.
			</Notice>
		</Cell>
		<Cell label="A hidden source: the unknown-player grey, upright, no shape">
			<p class="inline-demo">Spread by <PlayerName player={null} name="Unknown" /></p>
		</Cell>
	</Section>

	<!-- ── Marks ───────────────────────────────────────────────────────── -->

	<Section
		id="marks"
		title="Marks"
		blurb="The house marks. Each is one component, drawn once, and every screen borrows it. A mark must render from something the app ships, never a typed character."
	>
		<div class="specimens compact">
			<Cell label="PlayerShape · five seats">
				<span class="size-run">
					{#each PLAYER_SHAPES as _s, i (i)}
						<PlayerShape seat={i + 1} size={24} label="seat {i + 1}" />
					{/each}
				</span>
			</Cell>
			<Cell label="ClockMark · you, other, inherited">
				<ClockMark tone="you" size={24} label="waiting on you" />
				<ClockMark tone="other" size={24} label="waiting on someone else" />
				<ClockMark size={24} label="inherits the text colour" />
				<ClockMark tone="you" />
			</Cell>
			<Cell label="BarbuteMark · war, 16 / 24 / 32">
				<BarbuteMark label="war" />
				<BarbuteMark size={24} label="war" />
				<BarbuteMark size={32} label="war" />
			</Cell>
			<Cell label="DieMark · 16 / 20 / 32">
				<DieMark size={16} label="a die" />
				<DieMark label="a die" />
				<DieMark size={32} label="a die" />
			</Cell>
			<Cell label="StarMark · the main character (solid), and the control that makes one (outline)">
				<StarMark size={24} label="main character" />
				<StarMark size={24} outline label="make main character" />
				<StarMark />
			</Cell>
			<Cell
				label="FloorMark · a Tones tile someone else holds: 16px on a tile (white on the tone fill), 14px on the key's chip"
			>
				<span class="tone-sample floor-sample never"><FloorMark label="someone raised it" /></span>
				<span class="tone-sample floor-sample chip"><FloorMark size={14} label="someone raised it" /></span>
			</Cell>
			<Cell label="ToneMark · warning, danger, success, info (a notice's marks; colour comes from the caller)">
				<span class="tone-sample warning"><ToneMark tone="warning" size={24} label="warning" /></span>
				<span class="tone-sample danger"><ToneMark tone="danger" size={24} label="danger" /></span>
				<span class="tone-sample success"><ToneMark tone="success" size={24} label="success" /></span>
				<span class="tone-sample info"><ToneMark tone="info" size={24} label="info" /></span>
			</Cell>
			<Cell label="ToneMark · the success tick on a picked card, in bright gold">
				<span class="tone-sample picked"><ToneMark tone="success" size={24} label="picked" /></span>
				<ToneMark tone="success" />
			</Cell>
			<Cell
				label="Blue dot (NewDot) · new since you looked, clears when you look. Inline beside words; on a door's label it sits on the corner"
			>
				<span class="with-dot">Chat <NewDot /></span>
				<span class="corner-label">Chat <NewDot corner label="new messages" /></span>
				<NewDot />
			</Cell>
			<Cell
				label="Red badge (CornerMark act) · needs you, stays until you act. Play's tab, and your own chip while an asset is at risk"
			>
				<span class="corner-label">Play <CornerMark tone="act" label="your move" /></span>
				<span class="chip compact corner-chip">You <CornerMark tone="act" /></span>
				<span class="chip compact corner-chip">carol</span>
			</Cell>
			<Cell label="RowMark · 20px: caret (shut, open) expands here; arrow opens elsewhere, and says … while it waits">
				<RowMark kind="caret" />
				<RowMark kind="caret" open />
				<RowMark kind="arrow" />
				<RowMark kind="arrow" busy />
			</Cell>
			<Cell label="CrownGlyph · monarch, successors">
				<CrownGlyph mark={{ role: 'monarch' }} size={24} />
				<CrownGlyph mark={{ role: 'successor', ordinal: 1 }} size={24} />
				<CrownGlyph mark={{ role: 'successor', ordinal: 2 }} size={24} />
			</Cell>
			<Cell label="LogMark · the older log families">
				<span class="log-run">
					{#each ['plan', 'roll', 'law', 'scene', 'ranking', 'clock', 'war'] as family (family)}
						<span class="log-mark-box"><LogMark {family} /></span>
					{/each}
				</span>
			</Cell>
			<Cell label="LogMark · notes: the marginalia sheet, its tear, and the pencil for written words">
				<span class="log-run">
					{#each ['marginalia', 'tear', 'written'] as family (family)}
						<span class="log-mark-box"><LogMark {family} /></span>
					{/each}
				</span>
			</Cell>
			<Cell label="Log marks in a meaning colour: asset taken, destroyed, leveraged; a note torn">
				<span class="log-run">
					<span class="log-mark-box taken"><AssetTypeIcon type="holding" size={16} /></span>
					<span class="log-mark-box broken"><AssetTypeIcon type="holding" size={16} /></span>
					<span class="log-mark-box leveraged"><AssetTypeIcon type="holding" size={16} /></span>
					<span class="log-mark-box broken"><LogMark family="tear" /></span>
				</span>
			</Cell>
			<Cell label="LogMark · the map pin, for a Hailing From claim">
				<span class="log-mark-box"><LogMark family="place" /></span>
			</Cell>
		</div>
		<p class="note">
			The new clock and barbute are LogMark families too (the last two above), so the app keeps one place where marks
			are drawn. The sheet is a note on an asset, the tear is that sheet torn, and the pencil (<code>written</code>) is
			for words a player wrote that are not a note. <code>PlayerShape</code>, <code>NewDot</code> and
			<code>CornerMark</code> are filled shapes at small sizes, so they have their own components.
		</p>
	</Section>

	<!-- ── Recipes ─────────────────────────────────────────────────────── -->

	<Section
		id="buttons"
		title="Buttons"
		blurb="Six looks, and every square button is one of them. Filled is the step's next move; an outline is anything else you can press. Main is the one deep-gold fill. Secondary is a deep-gold outline. Done (but you can still change it) is a green outline. Greyed out can't be pressed yet. Submitted is done for good. Quiet (underlined words, no box) is only for an action the app advises against. Always at least 44px tall."
	>
		<div class="specimens compact">
			<Cell label="1 · main · .action-btn.primary: the step's one filled button">
				<button class="action-btn primary">Commit</button>
			</Cell>
			<Cell label="2 · secondary · .action-btn.secondary: a 1px deep-gold outline and deep-gold words, no fill">
				<button class="action-btn secondary">Pass</button>
			</Cell>
			<Cell label="3 · greyed out · can't be pressed yet, and every button on a watcher's copy">
				<button class="action-btn primary" disabled>Send</button>
			</Cell>
			<Cell label="4 · done · .action-btn.done-btn.active: a 1px green outline, green words and tick, no fill">
				<button class="action-btn primary done-btn active">Ready ✓ (tap to undo)</button>
			</Cell>
			<Cell label="5 · submitted · .action-btn.submitted: greyed out with a green tick, done for good">
				<button class="action-btn submitted" disabled aria-disabled="true">
					<ToneMark tone="success" /> Submitted
				</button>
			</Cell>
			<Cell
				label="6 · quiet · .action-btn.quiet: secondary-grey underlined words, no box, only for an action the app advises against"
			>
				<button class="action-btn quiet">Turn off both on this device</button>
			</Cell>
			<Cell label="greyed out · quiet: faint words, still no box">
				<button class="action-btn quiet" disabled>Turn off both on this device</button>
			</Cell>
			<Cell
				label="the secondary beside a field and an option card: they keep the raised fill and grey border, so only the button is gold"
			>
				<div class="sg-col sg-beside">
					<input placeholder="Name your new peer asset…" aria-label="Name your new peer asset" />
					<OptionCard title="An option card" description="A choice with a sentence under it." />
					<button class="action-btn secondary">Skip vote</button>
				</div>
			</Cell>
			<Cell label="greyed out · secondary, disabled">
				<button class="action-btn secondary" disabled>Pass</button>
			</Cell>
			<Cell label="greyed out · aria-disabled (still tappable, to explain why)">
				<button class="action-btn primary" aria-disabled="true">Join</button>
			</Cell>
			<Cell
				label="the step's button row · .step-actions: the main button takes twice the room, and the other sits beside it"
			>
				<div class="step-actions sg-col">
					<button class="action-btn primary">Commit</button>
					<button class="action-btn secondary">Pass</button>
				</div>
			</Cell>
			<Cell
				label="the stacking row · .step-actions.stacking: for labels that are sentences, so the two stack full width on a phone"
			>
				<div class="step-actions stacking sg-col">
					<button class="action-btn primary">Leverage none — let the roll fail</button>
					<button class="action-btn secondary">Keep the current target</button>
				</div>
			</Cell>
			<Cell
				label="in Play, a button that makes or declines a move is centred · inside .play-steps, the Play pane's container; nothing on the button asks for it"
			>
				<div class="play-steps sg-col sg-beside">
					<input placeholder="What did you find?" aria-label="What did you find?" />
					<button class="action-btn primary">Declare truth</button>
				</div>
			</Cell>
			<Cell
				label="two buttons side by side are centred as a group (.form-actions); one that makes no move keeps its place (.not-a-move)"
			>
				<div class="play-steps sg-col sg-beside">
					<div class="form-actions">
						<button class="action-btn primary">Join</button>
						<button class="action-btn secondary">Decline</button>
					</div>
					<button class="action-btn secondary not-a-move">Send someone else</button>
				</div>
			</Cell>
		</div>
		<p class="note">
			Hover lifts the main button's gold and lightens the secondary's border. Focus draws a 2px bright gold ring, offset
			from the edge. Tab to any button to see it. A button with no variant at all is a bug (the browser draws its own),
			and a test fails it.
		</p>
	</Section>

	<Section
		id="chips"
		title="Chips"
		blurb="A chip is a fully rounded control for choosing among a few things. Selected is a 2px bright gold border and bright gold text, with no fill. Choosing one never moves it or its neighbours."
	>
		<div class="specimens">
			<Cell label="choice · selected, resting (tap to switch)">
				<Chip selected={choice === 'aid'} onclick={() => (choice = 'aid')}>Aid</Chip>
				<Chip selected={choice === 'interfere'} onclick={() => (choice = 'interfere')}>Interfere</Chip>
			</Cell>
			<Cell label="compact tab chips · with the new dot on the label's corner">
				<Chip compact kind="tab" selected={subTab === 'events'} onclick={() => (subTab = 'events')}>Events</Chip>
				<Chip compact kind="tab" selected={subTab === 'laws'} onclick={() => (subTab = 'laws')}>
					<span class="corner-label">Laws <NewDot corner label="new laws" /></span>
				</Chip>
				<Chip compact kind="tab" selected={subTab === 'rumors'} onclick={() => (subTab = 'rumors')}>Rumors</Chip>
			</Cell>
			<Cell
				label="someone else's pick · theirs: the same frame, in the secondary text colour, never gold (a watcher's view of the focus player's choice)"
			>
				<div class="chip-row">
					<Chip selected theirs>Aid</Chip>
					<Chip selected theirs disabled>Interfere</Chip>
				</div>
			</Cell>
			<Cell label="disabled">
				<Chip disabled>Unavailable</Chip>
				<Chip selected disabled>Chosen, locked</Chip>
			</Cell>
			<Cell
				label="player chips · PlayerChips: the player's shape, then their name in their colour; the pick is the border alone, and a locked row keeps the colours"
			>
				<div class="step-col">
					<PlayerChips
						players={players.slice(0, 3)}
						isActive={(p) => pickedPlayer === p.id}
						onSelect={(p) => (pickedPlayer = pickedPlayer === p.id ? null : p.id)}
					/>
					<PlayerChips players={players.slice(0, 3)} isActive={(p) => p.id === 2} onSelect={() => {}} readOnly />
				</div>
			</Cell>
		</div>
		<p class="note">
			A choice wears no meaning colour: the two chips above are told apart by their words, and the one picked is the one
			in bright gold. Hover lightens the border; focus draws the bright gold ring.
		</p>
	</Section>

	<Section
		id="options"
		title="Option cards"
		blurb="An option that needs more than a word is a card: a title, a sentence under it, and a level when it has one. It is a control, so it has the neutral control border. Selected is the 2px bright gold border with no fill, plus a tick at the end of the row. Locked is a hairline and faint words, and says why in words under the sentence."
	>
		<Cell label="rest, selected and locked · OptionCard (tap to switch the first two)">
			<div class="option-list sg-col">
				<OptionCard
					title="Control leverage"
					description="Leverage the target preparer's assets onto their roll."
					selected={option === 'one'}
					onclick={() => (option = 'one')}
				/>
				<OptionCard
					title="Perform steps"
					description="Submit the target plan's make or mar choice in their place."
					selected={option === 'two'}
					onclick={() => (option = 'two')}
				/>
				<OptionCard
					title="Keep assets"
					description="Receive any assets the target plan would have given its preparer."
					reason="This plan gives its preparer no assets to keep."
					aria-disabled="true"
				/>
			</div>
		</Cell>
		<Cell label="with a level · a signed number before the text, and a locked option names what it needs">
			<div class="option-list sg-col">
				<OptionCard badge="+1" title="Legal" description="Everything went according to plan." selected />
				<OptionCard badge="+2" title="Conspiracy" description="The peer was in on it." />
				<OptionCard badge="+3" title="Forfeit" description="You take the requested peer." reason="needs +3" disabled />
			</div>
		</Cell>
		<Cell label="with a die at the end of the row · the duel's stake line (aside)">
			<div class="option-list sg-col">
				<OptionCard title="The Old Ledger" selected>
					{#snippet aside()}
						<DieTile face={4} color={playerColor({ token_color: null, seat_order: 1 })} label="Ash's die" />
					{/snippet}
				</OptionCard>
				<OptionCard title="Lady Merrow">
					{#snippet aside()}
						<DieTile face={2} color={playerColor({ token_color: null, seat_order: 1 })} label="Ash's die" />
					{/snippet}
				</OptionCard>
			</div>
		</Cell>
		<Cell label="someone else's pick · theirs: the same frame and badge, in the secondary text colour, never gold">
			<div class="option-list sg-col">
				<OptionCard
					title="Control leverage"
					description="Leverage the target preparer's assets onto their roll."
					selected
					theirs
				/>
				<OptionCard badge="+2" title="Conspiracy" description="The peer was in on it." selected theirs disabled />
			</div>
		</Cell>
		<p class="note">
			A card wears no meaning colour: its words tell it apart. Hover lightens the border and a selected card keeps its
			gold. Focus draws the bright gold ring. Lock a card with
			<code>disabled</code>, or with <code>aria-disabled</code> where a tap should say why.
		</p>
	</Section>

	<Section
		id="checkboxes"
		title="Checkboxes"
		blurb="A yes-or-no that is sent with the rest of a form, with its words beside it. It is the asset card's box: 24px, a neutral control border, and when ticked the 2px bright gold border with a tick and no fill. The whole row is the tap target (44px at least), and whatever it does goes in words under its label, never in a tooltip."
	>
		<div class="specimens wide">
			<Cell label="rest and ticked · Checkbox (tap a row to switch it)">
				<div class="sg-col">
					<Checkbox bind:checked={ticked.plain} label="Surrender after this payment" />
					<Checkbox checked label="Ticked" />
				</div>
			</Cell>
			<Cell label="with an explanation under the words, in secondary text">
				<div class="sg-col">
					<Checkbox
						bind:checked={ticked.explained}
						label="Surrender after this payment"
						description="Each opponent who hasn't surrendered takes one asset of their choice from you."
					/>
				</div>
			</Cell>
			<Cell label="locked · a hairline and faint words, never opacity; the reason is in words under the explanation">
				<div class="sg-col">
					<Checkbox
						disabled
						label="Surrender after this payment"
						description="After this payment is recorded you are marked surrendered."
						reason="Doesn't apply when proposing peace."
					/>
					<Checkbox checked disabled label="Ticked, then locked" />
				</div>
			</Cell>
		</div>
		<p class="note">
			There are no plain browser checkboxes in the app, and a test fails on one. The asset cards in Game pieces draw the
			same box, from the same stylesheet. A setting that acts the moment it is flipped (the chat's "Hide edits") is a
			switch, and a choice among a few words is a chip. Hover raises the row; focus draws the bright gold ring on the
			box, so tab to one to see it.
		</p>
	</Section>

	<Section
		id="rows"
		title="Rows"
		blurb="A tappable row is a plain line with a hairline beneath it. Its mark is the only sign that it can be pressed; there is no box and no fill. A chevron pointing down (up when open) expands in place; a chevron pointing right opens something elsewhere. A disclosure's line sits under the row while it is shut and moves under the content when it opens, so the line shows where the open content ends."
	>
		<div class="specimens wide">
			<Cell label="Disclosure · shut, then open: the line moves under the content, nothing is filled">
				<div class="list">
					<ChecklistRow id="sg-dis-shut" title="Shut: the line is under the row" action="expand">
						<p class="muted-text">Not shown.</p>
					</ChecklistRow>
					<ChecklistRow id="sg-dis-open" title="Open: the line is under this" action="expand" defaultOpen>
						<p class="muted-text">The content, and then the line.</p>
					</ChecklistRow>
				</div>
			</Cell>
			<Cell label="The two marks side by side: opens here (⌄, flips up) and opens elsewhere (›)">
				<div class="list">
					<ChecklistRow id="sg-mark-here" title="Opens here" action="expand" />
					<ChecklistRow title="Opens elsewhere" action="navigate" />
				</div>
			</Cell>
			<Cell label="HelpDisclosure · the explainer: the deep-gold ? and the title in main text, shut and open">
				<div class="list">
					<HelpDisclosure id="sg-help-shut" title="What can happen?">
						<p class="muted-text">Not shown.</p>
					</HelpDisclosure>
					<HelpDisclosure id="sg-help-open" title="How the rankings work" defaultOpen>
						<p class="muted-text">What the step does, in a line or two.</p>
					</HelpDisclosure>
				</div>
			</Cell>
			<Cell label="FinishedStep · a finished line with a detail opens the same way">
				<div class="list">
					<FinishedStep>
						{#snippet mark()}<DieMark label="a die" />{/snippet}
						Rolled a make
						{#snippet detail()}The dice, and the line under them.{/snippet}
					</FinishedStep>
					<FinishedStep open>
						{#snippet mark()}<DieMark label="a die" />{/snippet}
						Rolled a make
						{#snippet detail()}The dice, and the line under them.{/snippet}
					</FinishedStep>
				</div>
			</Cell>
			<Cell label="ChecklistRow · expands (shut, open), opens elsewhere, nothing to do">
				<div class="list">
					<ChecklistRow
						id="sg-row-shut"
						title="A row that expands"
						subtitle="One line under the title"
						glyph="help"
						action="expand"
						state={{ text: '4 set' }}
					>
						<p class="muted-text">The body appears here.</p>
					</ChecklistRow>
					<ChecklistRow id="sg-row-open" title="Already open" action="expand" defaultOpen>
						<p class="muted-text">The body is the caller's own markup.</p>
					</ChecklistRow>
					<ChecklistRow
						title="A row that opens a sheet"
						glyph="circle"
						action="navigate"
						onSelect={() => (sheetOpen = true)}
					/>
					<ChecklistRow title="Finished, nothing to do" glyph="tick" tone="done" state={{ text: 'done', tone: 'on' }} />
				</div>
			</Cell>
			<Cell label="state words and tones">
				<div class="list">
					<ChecklistRow title="Neutral state" state={{ text: '2 of 3' }} />
					<ChecklistRow title="A switch worth turning on" state={{ text: 'off', tone: 'off' }} action="navigate" />
					<ChecklistRow
						title="A deadline"
						tone="warn"
						state={{ text: 'last chance', tone: 'warn' }}
						action="navigate"
					/>
					<ChecklistRow
						title="Something at risk"
						tone="risk"
						state={{ text: 'at risk', tone: 'risk' }}
						action="navigate"
					/>
					<ChecklistRow title="The primary item" tone="primary" action="navigate" />
				</div>
			</Cell>
			<Cell label="TableRoster · inert (clock on you and on Mira)">
				<div class="list">
					<TableRoster {players} currentPlayerID={1} waitingPlayerIDs={waiting} />
				</div>
			</Cell>
			<Cell label="TableRoster · tappable, with trailing content">
				<div class="list">
					<TableRoster players={players.slice(0, 3)} currentPlayerID={1} waitingPlayerIDs={waiting} onSelect={() => {}}>
						{#snippet trailing()}<span class="muted-text small">3 peers</span>{/snippet}
					</TableRoster>
				</div>
			</Cell>
		</div>
		<p class="note">
			A row is at least 44px tall. Hover lifts it to the raised surface; focus draws the bright gold ring inside it so a
			list's edges never clip it.
		</p>
	</Section>

	<Section
		id="status"
		title="Status words"
		blurb="Where a thing stands, as small capitals in a colour. They are never chips: a border or fill would make them look pressable. Plain secondary is right for a state; take a meaning colour only for a result, and always beside the word."
	>
		<ul class="status-list">
			<li><span class="status-word">Resolving</span><code>.status-word</code></li>
			<li><span class="status-word">Set aside</span><code>.status-word</code></li>
			<li><span class="status-word success">Make</span><code>.success</code></li>
			<li><span class="status-word danger">Mar</span><code>.danger</code></li>
			<li><span class="status-word warning">Off</span><code>.warning</code></li>
		</ul>
	</Section>

	<Section
		id="notices"
		title="Notices"
		blurb="A notice is a mark and coloured text, like a log line: it sits inside a step, so it is a group, not a thing to touch, and gets no box and no tint. The mark is centred on the first line however far the words wrap."
	>
		<div class="specimens wide">
			<Cell label="warning"><Notice tone="warning">Sample notice about a cost or a risk.</Notice></Cell>
			<Cell label="danger"><Notice tone="danger">Sample notice that something is lost.</Notice></Cell>
			<Cell label="success"><Notice tone="success">Sample notice that it worked.</Notice></Cell>
			<Cell label="info"><Notice tone="info">Sample notice with information or a gain.</Notice></Cell>
			<Cell label="wrapping">
				<Notice tone="warning">
					A longer sample notice that wraps onto a second and a third line, to show the mark staying beside the first
					line and the words hanging cleanly.
				</Notice>
			</Cell>
			<Cell label="with a house mark of the noun instead of the default">
				<Notice tone="danger">
					{#snippet mark()}<LogMark family="tear" />{/snippet}
					Sample notice wearing a different house mark.
				</Notice>
			</Cell>
		</div>
		<Cell label="CharCounter · appears within five of the limit (type in the box)">
			<div class="counter">
				<input aria-label="Sample field" maxlength="20" bind:value={counterText} />
				<CharCounter value={counterText} max={20} />
			</div>
		</Cell>
	</Section>

	<Section
		id="sheets"
		title="Sheets"
		blurb="A sheet is the one layer that floats above the panes: a raised surface rounded on its top corners, with a scrim behind it and a soft shadow, which only sheets get. It has a title in deep gold and a 44px close button. Sheets never nest, except that Help opens over another sheet from a small &quot;?&quot; mark inside it."
	>
		<Cell label="RetinueSheet · tap to open; close with the button, the scrim, Escape or Back">
			<button class="action-btn secondary" onclick={() => (sheetOpen = true)}>Open the example sheet</button>
		</Cell>
	</Section>

	<Section
		id="pieces"
		title="Game pieces"
		blurb="Asset cards and marginalia tiles are the pieces a player touches and reads. Each takes the warm border, the piece corner and the raised surface. Whose a card is shows as the owner's shape beside its name; its status is a word, and orange is leverage. Selected is the bright gold border with no fill, plus a tick."
	>
		<Cell label="Marginalia tile · filled, torn, titled, empty slot">
			<div class="tile-run">
				<div class="m-tile">Keeps the harbour ledgers.</div>
				<div class="m-tile torn">Owes the crown a ship.</div>
				<div class="m-tile titled">The Monarch <CrownGlyph mark={{ role: 'monarch' }} size={14} /></div>
				<div class="m-tile empty"></div>
			</div>
		</Cell>
		<div class="specimens wide">
			<Cell label="Asset card · not picked (tap the box to pick it)">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardPlain}
						ownerColor={playerColor({ token_color: null, seat_order: 1 })}
						selectable
						selected={cardPicked}
						onToggle={() => (cardPicked = !cardPicked)}
						defaultExpanded
					/>
				</div>
			</Cell>
			<Cell label="Asset card · selected: bright gold border and a tick, no fill">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardPlain}
						ownerColor={playerColor({ token_color: null, seat_order: 2 })}
						selectable
						selected
						onToggle={() => {}}
					/>
				</div>
			</Cell>
			<Cell label="Asset card · someone else's pick: the same frame and tick, in the secondary text colour, never gold">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardPlain}
						ownerColor={playerColor({ token_color: null, seat_order: 2 })}
						selectable
						selected
						theirs
						disabled
					/>
				</div>
			</Cell>
			<Cell label="Asset card · leveraged: the orange die alone, with the owner under the name">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardLeveraged}
						ownerColor={playerColor({ token_color: null, seat_order: 3 })}
						ownerLabel="Owned by Rose"
					/>
				</div>
			</Cell>
			<Cell label="Asset card · can't be picked: greyed out, not faded">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardMain}
						ownerColor={playerColor({ token_color: null, seat_order: 4 })}
						selectable
						disabled
						onToggle={() => {}}
					/>
				</div>
			</Cell>
			<Cell label="Asset card · a torn note, struck through with a red tear">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardTorn}
						ownerColor={playerColor({ token_color: null, seat_order: 5 })}
						defaultExpanded
					/>
				</div>
			</Cell>
			<Cell label="Asset card · yours, one note left and a slot free: the count and caret are red">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardAtRisk}
						ownerColor={playerColor({ token_color: null, seat_order: 1 })}
						viewerID={cardAtRisk.owner_id}
						defaultExpanded
					/>
				</div>
			</Cell>
			<Cell label="Asset card · yours, open (the retinue): notes you tap to edit, the red add line, secrets, the foot">
				<div class="piece-col">
					{#snippet ownAfter()}
						<li class="card-line add at-risk">
							<button type="button" class="card-line-btn">
								<span class="card-line-glyph" aria-hidden="true">+</span>
								Add a marginalia — one break could destroy them
							</button>
						</li>
					{/snippet}
					{#snippet ownSecrets()}
						<h3 class="sub-heading">Secrets</h3>
						<ul class="card-lines">
							<li class="card-line">
								<span class="card-line-glyph" aria-hidden="true">·</span><span>Owes bob a life.</span>
							</li>
							<li class="card-line" style="color: var(--color-text-faint); font-size: var(--text-small)">
								<span class="card-line-glyph" style="color: var(--color-text-faint)" aria-hidden="true">·</span><span>
									1 more, hidden from you
								</span>
							</li>
							<li class="card-line add">
								<button type="button" class="card-line-btn">
									<span class="card-line-glyph" aria-hidden="true">+</span>Write a secret
								</button>
							</li>
						</ul>
					{/snippet}
					{#snippet ownFoot()}
						<div class="card-foot">
							<button type="button" class="card-line-btn">
								<span class="card-line-glyph" aria-hidden="true"><LogMark family="written" /></span>Rename
							</button>
							<button type="button" class="card-line-btn">
								<span class="card-line-glyph accent" aria-hidden="true"><StarMark size={16} outline /></span>Make main
								character
							</button>
						</div>
					{/snippet}
					<AssetCardSelectable
						asset={cardOwn}
						ownerColor={playerColor({ token_color: null, seat_order: 1 })}
						viewerID={cardOwn.owner_id}
						showOwner={false}
						knownSecretCount={1}
						defaultExpanded
						sectioned
						onEditNote={() => {}}
						afterNotes={ownAfter}
						secrets={ownSecrets}
						foot={ownFoot}
					/>
				</div>
			</Cell>
			<Cell label="Asset card · someone else's, one note left: no red, since only its owner can act on the warning">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardAtRisk}
						ownerColor={playerColor({ token_color: null, seat_order: 2 })}
						showOwner={false}
						viewerID={2}
						sectioned
					/>
				</div>
			</Cell>
			<Cell label="Asset card · destroyed: faint, “Destroyed” in red under the name, no die">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardDestroyed}
						ownerColor={playerColor({ token_color: null, seat_order: 2 })}
						showOwner={false}
					/>
				</div>
			</Cell>
			<Cell label="Asset card · picking a note: the card holding it takes the gold border">
				<div class="piece-col">
					<AssetCardSelectable
						asset={cardMarginalia}
						ownerColor={playerColor({ token_color: null, seat_order: 2 })}
						marginaliaSelectable
						selectedMarginaliaID={notePicked}
						onMarginaliaToggle={(id) => (notePicked = notePicked === id ? null : id)}
					/>
				</div>
			</Cell>
		</div>
	</Section>

	<Section
		id="steps"
		title="Play steps"
		blurb="The Play pane reads as a plan's steps in order. Finished steps are one line each, and only the open step is expanded, under a heading that states the current ask. The roll is one of the steps. There are no boxes: a step is a heading and space, and the only things drawn as objects are what you press."
	>
		<Cell
			label="Step heading · the step alone in deep gold (18px) under a who-line (14px): &quot;Your move&quot; in bright gold, or faint &quot;Waiting on&quot; and the players' names in their colours. At most two names, then &quot;and others&quot;; when you are one of several it names one other (&quot;also&quot;), then &quot;and others&quot;. It reads aloud as &quot;Waiting on Wren and otto. The plan’s delay.&quot;"
		>
			<div class="step-col sg-col">
				{#each whoStates as [situation, heading] (situation)}
					<div class="who-state">
						<span class="who-state-name">{situation}</span>
						<StepHeading {heading} />
					</div>
				{/each}
			</div>
		</Cell>
		<Cell
			label="Sub-heading and field label · a sub-heading names one part of the step: 12px, uppercase, letter-spaced, deep gold, with no colon, question mark or count. The sentences under it stay body size; a field's prompt is a 14px secondary label. Sub-steps are told apart by space alone"
		>
			<div class="step-groups sg-col">
				<div class="choices-section">
					<p class="choices-header">Join the council</p>
					<p class="ft-prompt">
						Leverage one of your assets to join the debate. It becomes a die you can use in the roll, to help or to
						interfere.
					</p>
					<p class="picker-label">Your un-leveraged assets</p>
				</div>
				<div class="choices-section">
					<p class="choices-header">When will I see you again</p>
					<p class="ft-prompt">
						Each of you reveals a die for how many rows until you meet again. If either of you parts ways, there is no
						next meeting.
					</p>
					<p class="picker-label">Rows until you meet again</p>
				</div>
			</div>
		</Cell>
		<Cell
			label="Set piece · the game brings two named pieces face to face: centred, the scene in quotes, each player's name in their colour, the peers in italic deep gold at 18px, the connector a small faint uppercase label. It carries no difficulty line (the meter shows it)"
		>
			<div class="step-groups sg-col">
				<SetPiece
					{players}
					a={{ playerID: 1, peer: 'Lady Vey' }}
					b={{ playerID: 2, peer: 'Ser Ott' }}
					connector="meets"
					scene="They meet where the river bends, after vespers."
					label="The meeting"
				/>
				<SetPiece
					{players}
					a={{ playerID: 1, peer: 'Ser Ott' }}
					b={{ playerID: 3, peer: 'Dame Orr' }}
					connector="faces"
				/>
			</div>
		</Cell>
		<Cell
			label="Quoted player text · what the open step is about is centred under a small deep-gold label with the player's name in colour: 16px, at most 320px wide, in its own quotation marks. Typed text stays left-aligned in its field; a finished step keeps it to one line"
		>
			<div class="step-groups sg-col">
				<QuotedText text="No private armies may be raised within the city walls.">
					{#snippet label()}<PlayerName {players} id={1} /> proposes{/snippet}
				</QuotedText>
				<QuotedText
					text="The Duke’s heir was seen leaving the chapel at midnight, and the priest who let him in has not been seen since."
					note="How it's spreading: whispered at the market."
				>
					{#snippet label()}The rumor{/snippet}
				</QuotedText>
			</div>
		</Cell>
		<Cell
			label="The preparation line · carries the facts fixed at preparation, so a resolving plan never points back to a log line (the open step has no &quot;Targeting&quot; line of its own). One line like every finished step: cut where it does not fit, and it opens to the whole of it"
		>
			<div class="step-col">
				<FinishedStep>
					{#snippet mark()}<LogMark family="plan" />{/snippet}
					<PlayerName {players} id={3} /> prepared Make Demands against <PlayerName {players} id={1} />'s Seek Answers
					(row 5)
				</FinishedStep>
			</div>
		</Cell>
		<Cell
			label="What a set piece settled · later steps carry it as plain text in the finished line, not the set piece again (Propose Duel's bouts and roll)"
		>
			<div class="step-col">
				<FinishedStep>
					{#snippet mark()}<span class="stakes-mark"><AssetTypeIcon type="peer" size={16} /></span>{/snippet}
					Stakes set: <PlayerName {players} id={1} />'s <AssetName name="Ser Ott" /> faces <PlayerName
						{players}
						id={3}
					/>'s <AssetName name="Dame Orr" />
				</FinishedStep>
			</div>
		</Cell>
		<Cell
			label="Finished steps · always one line. A line that fits is plain; one with more to say, or one cut with an ellipsis where it does not fit (or holding a line break), opens in place (caret) to the whole text, then the detail"
		>
			<div class="step-col">
				<FinishedStep>
					{#snippet mark()}<LogMark family="plan" />{/snippet}
					otto prepared Seek Answers
				</FinishedStep>
				<FinishedStep>
					{#snippet mark()}<LogMark family="written" />{/snippet}
					otto: “Who really holds the western holdfast, and for how long, and on whose word?”
				</FinishedStep>
				<FinishedStep>
					{#snippet mark()}<DieMark size={16} />{/snippet}
					Rolled <span class="status-word success">Make</span> · 2 distinct faces, difficulty 2
					{#snippet detail()}
						<div class="tile-run">
							<DieTile face={3} color={playerColor({ token_color: null, seat_order: 3 })} label="otto's die" />
							<DieTile face={5} color={playerColor({ token_color: null, seat_order: 3 })} label="otto's die" />
						</div>
					{/snippet}
				</FinishedStep>
			</div>
		</Cell>
		<Cell
			label="Dice · unrolled (the house die), rolled, cancelled and a repeat; the edge is the owner's colour, and dice carry no shape yet"
		>
			<div class="tile-run">
				<DieTile face={null} color={playerColor({ token_color: null, seat_order: 1 })} label="Lavender's die" />
				<DieTile face={4} color={playerColor({ token_color: null, seat_order: 2 })} label="Peridot's die" />
				<DieTile face={2} color={playerColor({ token_color: null, seat_order: 3 })} label="Rose's die" cancelled />
				<DieTile
					face={4}
					color={playerColor({ token_color: null, seat_order: 4 })}
					label="Sapphire's die, repeats a face"
					duplicate
				/>
			</div>
		</Cell>
		<Cell
			label="A finished delay reveal · each player's die is a numbered tile in their colour; someone who parted ways (the parting's own choice, no die) shows the words and no tile"
		>
			<RevealedFaces
				{players}
				participants={[
					{ player_id: 1, name_id: 1 },
					{ player_id: 2, name_id: 2 },
					{ player_id: 3, name_id: 3 },
				]}
				entries={[
					{ player_id: 1, face: 3 },
					{ player_id: 2, face: 5 },
					{ player_id: 3, face: 0 },
				]}
			/>
		</Cell>
		<Cell
			label="A choice in a step · a roll's choices (aid or interfere, easier or harder) wear no meaning colour; the one picked is bright gold, and the one main button names what it commits"
		>
			<div class="step-col">
				<div class="chip-row">
					<Chip selected>Easier (−1)</Chip>
					<Chip>Harder (+1)</Chip>
				</div>
				<Notice tone="warning">Lady Merrow will be leveraged.</Notice>
				<div class="chip-row">
					<button class="action-btn primary">Commit aid</button>
					<button class="action-btn secondary">Pass</button>
				</div>
			</div>
		</Cell>
		<Cell
			label="Groups in a step · .step-groups: 24px between groups, 12px between a group's own lines, a count after a sub-heading as a plain note"
		>
			<div class="step-groups sg-col">
				<div class="choices-section">
					<p class="choices-header">Your extra Makes</p>
					<p class="choices-note">0 of 2 taken.</p>
					<div class="chip-row">
						<Chip>Spread a rumor</Chip>
						<Chip>Introduce a peer</Chip>
					</div>
				</div>
				<div class="choices-section">
					<p class="choices-header">Your Mar</p>
					<p class="choices-note">Ash insists you take a Mar. 2 mars to settle. You choose which one.</p>
				</div>
			</div>
		</Cell>
	</Section>

	<Section
		id="war"
		title="The war band"
		blurb="Each war that is planned or under way has a band at the top of Play; pressing it opens the war's panel as a sheet. Red marks the war on the band's border and name, and joining or staying out is chosen with ordinary chips."
	>
		<Cell
			label="Bands · one for each live war: under way, and planned with &quot;and others&quot; (press the first to open its sheet)"
		>
			<div class="step-col">
				<WarBand plan={warUnderway} {players} onOpen={() => (warSheetOpen = true)} />
				<WarBand plan={warPlanned} {players} onOpen={() => (warSheetOpen = true)} />
			</div>
		</Cell>
		<Cell label="The war's name as a plain label (a treaty's byline)">
			<WarName plan={warUnderway} {players} />
		</Cell>
		<Cell label="The top of every war step: what can happen, the sides (a set piece), the casus belli">
			<div class="step-col">
				<WarOpening war={warState} plan={warUnderway} {players} />
			</div>
		</Cell>
		<Cell
			label="The way in, in the cost of battle · pick a side, pay against each opponent, and one button joins and pays (as Ash)"
		>
			<div class="step-col">
				<WarStatus
					war={warState}
					plan={warUnderway}
					{players}
					assets={joinerAssets}
					currentPlayerID={1}
					amParticipant={false}
					begun
					onChanged={() => {}}
					rereadWar={() => {}}
					setError={() => {}}
				/>
			</div>
		</Cell>
		<Cell label="…and between steps · the Join chips are faint, Stay out is live, and a line names the row">
			<div class="step-col">
				<WarStatus
					war={warBetween}
					plan={warUnderway}
					{players}
					currentPlayerID={1}
					amParticipant={false}
					begun
					onChanged={() => {}}
					rereadWar={() => {}}
					setError={() => {}}
				/>
			</div>
		</Cell>
	</Section>
</div>

<WarSheet
	plan={warSheetOpen ? warUnderway : null}
	war={warBetween}
	{players}
	ctx={{} as PlanContext}
	onClose={() => (warSheetOpen = false)}
>
	<WarOpening war={warBetween} plan={warUnderway} {players} />
	<WarStatus
		war={warBetween}
		plan={warUnderway}
		{players}
		currentPlayerID={1}
		amParticipant={false}
		begun
		onChanged={() => {}}
		rereadWar={() => {}}
		setError={() => {}}
	/>
</WarSheet>

<RetinueSheet open={sheetOpen} onClose={() => (sheetOpen = false)}>
	<h3 class="sheet-title">Example sheet</h3>
	<div class="sheet-demo">
		<p class="muted-text">
			A sheet holds the same pieces as the page: choices as chips, a cost in plain text, and one main button.
		</p>
		<div class="chip-row">
			<Chip selected={sheetChoice === 'one'} onclick={() => (sheetChoice = 'one')}>Option one</Chip>
			<Chip selected={sheetChoice === 'two'} onclick={() => (sheetChoice = 'two')}>Option two</Chip>
			<Chip selected={sheetChoice === 'out'} onclick={() => (sheetChoice = 'out')}>Neither</Chip>
		</div>
		<Notice tone="warning">Sample notice inside a sheet.</Notice>
		<button class="action-btn primary" onclick={() => (sheetOpen = false)}>Confirm</button>
	</div>
</RetinueSheet>

<style>
	/* The stakes line's mark: the peer icon in the step's faint slot (see ProposeDuelPanel). */
	.stakes-mark :global(.type-icon) {
		color: inherit;
	}
	.guide {
		max-width: 960px;
		margin: 0 auto;
		padding: var(--space-4) var(--space-4) var(--space-6);
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		color: var(--color-text);
	}

	.masthead {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	h1 {
		margin: 0;
		font-size: var(--text-title);
		color: var(--color-accent);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.lede {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
		max-width: 60ch;
		color: var(--color-text-secondary);
	}
	code {
		font-family: var(--font-mono);
		font-size: var(--text-label);
		color: var(--color-text-secondary);
	}

	/* A single scrolling line of anchors: sixteen wrapped links would take up
	   a whole phone screen. */
	.jump {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		gap: var(--space-4);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.jump a {
		display: inline-flex;
		align-items: center;
		min-height: var(--size-tap);
		white-space: nowrap;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		text-decoration: none;
	}
	.jump a:hover {
		color: var(--color-text);
	}
	.jump a:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* ── Token lists ─────────────────────────────────────────────────────── */
	.token-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
		gap: var(--space-4);
	}
	.token-list.tiles {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr));
	}
	.token {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}
	.token-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: var(--space-2);
		font-size: var(--text-small);
	}
	.value {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	.job {
		font-size: var(--text-label);
		line-height: 1.4;
		color: var(--color-text-faint);
	}
	.sample {
		line-height: 1.2;
		overflow-wrap: anywhere;
	}
	.sample.display {
		font-family: var(--font-display);
	}

	.gap .bar {
		display: block;
		height: 16px;
		background: var(--color-accent);
		border-radius: var(--radius-piece);
	}

	.tap-sample {
		display: block;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
	}
	.corner-sample {
		display: block;
		width: 100%;
		height: 56px;
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
	}
	.swatch {
		display: block;
		height: 56px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-piece);
	}
	.swatch.small {
		display: inline-block;
		width: 12px;
		height: 12px;
		border: 0;
		vertical-align: middle;
	}
	.box-sample {
		display: block;
		height: 56px;
		background: var(--color-surface);
	}
	.box-sample.piece {
		border-radius: var(--radius-piece);
	}
	.box-sample:not(.piece) {
		border-radius: var(--radius-control);
	}
	.rule-sample {
		display: block;
		height: 0;
		margin: var(--space-4) 0;
	}

	.ratios {
		display: flex;
		gap: var(--space-3);
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	.ratio {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.ratio-dot {
		display: inline-block;
		width: 12px;
		height: 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-piece);
	}
	.note {
		margin: 0;
		font-size: var(--text-label);
		line-height: 1.5;
		color: var(--color-text-faint);
		max-width: 60ch;
	}

	.heading-sample {
		font-size: var(--text-heading);
		color: var(--color-accent);
	}
	.meaning-sample {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-body);
	}
	.inline-demo {
		margin: 0;
		font-size: var(--text-body);
	}
	.player-sample {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-body);
	}
	.unknown-dot {
		display: inline-block;
		width: 12px;
		height: 12px;
		border-radius: var(--radius-dot);
		background: currentColor;
	}
	.size-run {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	/* ── Specimens ───────────────────────────────────────────────────────── */
	.specimens {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
		gap: var(--space-5) var(--space-4);
	}
	.specimens.compact {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 10rem), 1fr));
	}
	.specimens.wide {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
	}
	.status-list {
		list-style: none;
		margin: 0;
		padding: 0;
		max-width: 28rem;
		border-top: 1px solid var(--color-border);
	}
	.status-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: var(--size-tap);
		border-bottom: 1px solid var(--color-border);
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	/* Specimen only: the label a corner mark sits on. */
	.corner-label,
	.corner-chip {
		position: relative;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.corner-chip {
		color: var(--color-text);
	}
	.with-dot {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.log-run {
		display: inline-flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		color: var(--color-text-secondary);
	}
	.log-mark-box {
		display: block;
		width: 16px;
		height: 16px;
	}
	.log-mark-box :global(.type-icon) {
		color: inherit;
	}
	.log-mark-box.taken {
		color: var(--color-highlight);
	}
	.log-mark-box.broken {
		color: var(--color-danger);
	}
	.log-mark-box.leveraged {
		color: var(--color-leveraged);
	}
	.list {
		width: 100%;
		min-width: 0;
		border-top: 1px solid var(--color-border);
	}
	.counter {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: 20rem;
	}
	.sheet-demo {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		align-items: flex-start;
	}
	.tone-sample {
		display: inline-flex;
	}
	.tone-sample.warning {
		color: var(--color-warning);
	}
	.tone-sample.danger {
		color: var(--color-danger);
	}
	.tone-sample.success {
		color: var(--color-success);
	}
	.tone-sample.info {
		color: var(--color-highlight);
	}
	.tone-sample.picked {
		color: var(--color-you);
	}
	/* The floor arrow as it sits: white, on a tone fill or on the key's grey chip. */
	.tone-sample.floor-sample {
		padding: var(--space-1);
		border-radius: var(--radius-piece);
		color: var(--white);
	}
	.tone-sample.floor-sample.never {
		background: var(--color-danger-muted);
	}
	.tone-sample.floor-sample.chip {
		background: var(--color-neutral);
	}
	.tile-run {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 9rem), 1fr));
		gap: var(--space-2);
		width: 100%;
		max-width: 28rem;
	}
	.tile-run .m-tile {
		min-height: var(--size-tap);
	}
	/* A run of steps or a column of heading and choices: the width of a play column. */
	.step-col {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: min(100%, var(--layout-column-min));
	}
	/* A specimen that is itself a column (the option list, the group gap): the width of a play column. */
	.sg-col {
		width: min(100%, var(--layout-column-min));
	}
	.sg-beside {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* One state of the who-line, with its name above it in the page's own faint label. */
	.who-state {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.who-state-name {
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-faint);
	}
	.piece-col {
		width: 100%;
		min-width: 0;
	}
</style>
