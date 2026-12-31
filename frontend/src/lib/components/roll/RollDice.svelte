<!--
  RollDice.svelte — the roll's set piece (DECISIONS "The roll's sheet"): the difficulty over one empty
  space for each different face it asks, then the dice for and against under their players' names,
  and their fall. A Shake-Up roll asks for no number of faces, so it has no spaces drawn and its row
  of faces grows from the middle. It draws the moment `t` and nothing else (components/roll/rollLayout.ts): the sheet
  around it runs the clock.

  The dice are one layer over three empty zones, so a die can travel from its row to a space or down
  to the die that took it. The zones' places are measured, since a heading's names can wrap.

  A die from an asset opens that asset's card, before the dice fall and after; a place two dice share
  opens a card of their names once they are down. While they fall nothing here presses.
-->
<script lang="ts">
	import type { Asset, DiceRollDie, Player } from '#lib/api/index.js';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import {
		closePeek,
		nameClick,
		nameMouseDown,
		openedPeek,
		togglePeek,
		useAssetPeek,
		useAssetPeekLayer,
	} from '#lib/peek/assetPeek.svelte.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import { dieLabel, repeatDieIds, sharedPlaceWords } from '#lib/roll/rollDice.js';
	import { DOWN_MS, SHRINK_MS, UP_MS, type RollFall } from '#lib/roll/rollSteps.js';
	import {
		ROW_PX,
		STAGE_PX,
		fitX,
		TILE_PX,
		dieSpots,
		rowsOf,
		sharedPlaces,
		spaceSpots,
		type DieSpot,
		type SharedPlace,
		type Zone,
	} from './rollLayout.js';

	interface Props {
		fall: RollFall;
		difficulty: number;
		/** A Shake-Up roll, and whether the viewer rolled it: tokens, not a difficulty. */
		tokenRoll?: 'mine' | 'theirs' | null;
		/** Milliseconds since the dice began to shake; -1 before, Infinity once they are down. */
		t: number;
		players: Player[];
		assets: Asset[];
	}

	const { fall, difficulty, tokenRoll = null, t, players, assets }: Props = $props();

	/** The faces a shaking die tumbles through. */
	const TUMBLE = [5, 2, 4, 1];

	const running = $derived(t >= 0 && t < fall.verdictAt);
	const settled = $derived(t >= fall.verdictAt);
	const pressable = $derived(t < 0 || settled);
	const dice = $derived(fall.stops.map((s) => s.die));
	const repeats = $derived(repeatDieIds(dice));
	const spots = $derived(dieSpots(fall, difficulty, t));
	const spaces = $derived(spaceSpots(fall, difficulty, t));
	const places = $derived(settled ? sharedPlaces(fall, difficulty) : []);
	/** The dice a shared place covers: the place takes their tap. */
	const covered = $derived(new Set(places.flatMap((p) => p.dice.map((d) => d.id))));

	const forDice = $derived(dice.filter((d) => !d.is_interference));
	const against = $derived(dice.filter((d) => d.is_interference));
	const namesOf = (of: DiceRollDie[]) => [...new Set(of.map((d) => d.player_id))];

	// ── Where the zones are ───────────────────────────────────────────────
	let stage = $state<HTMLElement>();
	let zoneEls = $state<Partial<Record<Zone, HTMLElement>>>({});
	let tops = $state.raw<Record<Zone, number> | null>(null);
	let width = $state(STAGE_PX);
	$effect(() => {
		const el = stage;
		const { spaces: a, for: b, against: c } = zoneEls;
		if (!el || !a || !b) return;
		const measure = () => {
			tops = { spaces: a.offsetTop, for: b.offsetTop, against: c?.offsetTop ?? 0 };
			width = el.clientWidth || STAGE_PX;
		};
		measure();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	});

	// ── What a tap opens ──────────────────────────────────────────────────
	const data = useAssetPeek();
	const layer = useAssetPeekLayer();
	const uid = $props.id();

	const assetOf = (die: DiceRollDie) =>
		die.leveraged_asset_id == null ? undefined : assets.find((a) => a.id === die.leveraged_asset_id);

	const canOpen = (spot: DieSpot) =>
		pressable && !covered.has(spot.die.id) && layer != null && data != null && assetOf(spot.die) != null;

	/** The die or place whose card is open. */
	const openAnchor = $derived(openedPeek()?.anchor);

	function openAsset(e: MouseEvent, die: DiceRollDie) {
		const anchor = e.currentTarget as HTMLElement;
		nameClick(e, (keyboard) => {
			if (layer == null || die.leveraged_asset_id == null) return;
			togglePeek({
				kind: 'asset',
				assetID: die.leveraged_asset_id,
				layer,
				anchor,
				id: `${uid}-die-${die.id}`,
				keyboard,
			});
		});
	}

	const placeWords = (p: SharedPlace) => sharedPlaceWords(p.face, p.dice.length, p.kind);

	function openPlace(e: MouseEvent, p: SharedPlace) {
		const anchor = e.currentTarget as HTMLElement;
		nameClick(e, (keyboard) => {
			if (layer == null) return;
			togglePeek({
				kind: 'dice',
				title: placeWords(p),
				dice: p.dice.map((d) => ({
					id: d.id,
					face: d.face ?? 0,
					playerID: d.player_id,
					assetID: d.leveraged_asset_id,
				})),
				layer,
				anchor,
				id: `${uid}-place-${p.dice[0].id}`,
				keyboard,
			});
		});
	}

	// The stage goes: a card opened from a die on it goes with it.
	$effect(() => {
		const el = stage;
		if (!el) return;
		return () => {
			const open = openedPeek();
			if (open && el.contains(open.anchor)) closePeek();
		};
	});

	/** What a die says to a screen reader: nothing of what it did before it has landed. */
	const label = (die: DiceRollDie) => {
		const said = dieLabel(die, { players, assets, repeats, settled });
		return settled && die.face != null ? `${said}, a ${die.face}` : said;
	};

	const at = (spot: { zone: Zone; x: number; y: number }) =>
		tops ? `translate(${fitX(spot.x, width)}px, ${tops[spot.zone] + spot.y}px)` : '';
</script>

<div
	class="stage"
	class:running
	class:measured={tops != null}
	bind:this={stage}
	style:width="min({STAGE_PX}px, 100%)"
	style:--up-ms="{UP_MS}ms"
	style:--down-ms="{DOWN_MS}ms"
	style:--shrink-ms="{SHRINK_MS}ms"
>
	{#if tokenRoll}
		<p class="head">Tokens</p>
		<p class="rule">One for each different face</p>
	{:else}
		<p class="head">Difficulty: {difficulty}</p>
	{/if}
	<div class="zone spaces" bind:this={zoneEls.spaces} style:height="{TILE_PX}px" aria-hidden="true">
		{#each spaces as space, i (i)}
			<span class="space {space.look}" style:transform="translateX({fitX(space.x, width)}px)" style:--i={i}></span>
		{/each}
	</div>

	{#each [{ zone: 'for' as const, words: 'For', of: forDice }, { zone: 'against' as const, words: 'Against', of: against }] as side (side.zone)}
		{#if side.of.length > 0}
			<p class="head">
				{#if tokenRoll === 'mine'}
					<span>Your dice</span>
				{:else}
					<span>{side.words}:</span>
					{#each namesOf(side.of) as id (id)}
						<span class="who"><PlayerName {players} {id} label /></span>
					{/each}
				{/if}
			</p>
			<div class="zone" bind:this={zoneEls[side.zone]} style:height="{rowsOf(side.of.length) * ROW_PX}px"></div>
		{/if}
	{/each}

	{#each spots as spot (spot.die.id)}
		{const asset = $derived(assetOf(spot.die))}
		{const open = $derived(canOpen(spot))}
		{const edge = $derived(playerColorByID(spot.die.player_id, players))}
		<div class="die in-{spot.zone}" style:transform={at(spot)} style:z-index={spot.z} style:--k={spot.die.id % 5}>
			<svelte:element
				this={open ? 'button' : 'span'}
				type={open ? 'button' : undefined}
				class="tile {spot.look}"
				class:up-left={spot.paired === -1}
				class:down-right={spot.paired === 1}
				style:border-color={edge}
				role={open ? undefined : 'img'}
				aria-label={label(spot.die)}
				data-asset-peek={open ? '' : undefined}
				aria-expanded={open ? openAnchor?.id === `${uid}-die-${spot.die.id}-tile` : undefined}
				id="{uid}-die-{spot.die.id}-tile"
				onclick={open ? (e: MouseEvent) => openAsset(e, spot.die) : undefined}
				onmousedown={open ? nameMouseDown : undefined}
			>
				{#if spot.look === 'blank'}
					<span class="mark"><DieMark size={20} /></span>
					<span class="tumble" aria-hidden="true">
						{#each TUMBLE as face, i (face)}<span style:--n={i}>{face}</span>{/each}
					</span>
				{:else}
					<span class="face" aria-hidden="true">{spot.die.face}</span>
				{/if}
			</svelte:element>
			{#if asset}
				<span class="glyph" style:transform="translate({spot.glyphX}px, {spot.glyphY}px)" aria-hidden="true">
					<AssetTypeIcon type={asset.asset_type} />
				</span>
			{/if}
		</div>
	{/each}

	{#each places as place (place.dice[0].id)}
		<button
			type="button"
			class="place"
			style:transform={at(place)}
			aria-label={placeWords(place)}
			aria-expanded={openAnchor?.id === `${uid}-place-${place.dice[0].id}-hit`}
			id="{uid}-place-{place.dice[0].id}-hit"
			data-dice-peek
			onclick={(e) => openPlace(e, place)}
			onmousedown={nameMouseDown}
		></button>
	{/each}
</div>

<style>
	.stage {
		position: relative;
		flex: none;
		margin: 0 auto;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		column-gap: var(--space-2);
		margin: 0;
		padding: var(--space-5) 0 var(--space-2);
		color: var(--color-text-gold);
		font-size: var(--text-small);
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.head:first-child {
		padding-top: var(--space-2);
	}
	.rule {
		margin: 0 0 var(--space-2);
		text-align: center;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.who {
		letter-spacing: normal;
		text-transform: none;
	}

	.zone {
		position: relative;
	}
	.space {
		position: absolute;
		top: 0;
		left: 0;
		box-sizing: border-box;
		width: 48px;
		height: 48px;
		border: 1px dashed var(--color-border-control);
		border-radius: var(--radius-piece);
	}
	.space.lit {
		border: 1px solid var(--color-success);
		box-shadow: 0 0 0 2px var(--color-success);
	}
	.space.short {
		border: 2px dashed var(--color-danger);
	}

	.die,
	.place {
		position: absolute;
		top: 0;
		left: 0;
		width: 48px;
		height: 68px;
		visibility: hidden;
	}
	.measured .die,
	.measured .place {
		visibility: visible;
	}
	.die {
		pointer-events: none;
	}
	.place {
		z-index: 5;
		padding: 0;
		border: 0;
		background: none;
		border-radius: var(--radius-piece);
		cursor: pointer;
	}
	.tile {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		width: 48px;
		height: 48px;
		margin: 0;
		padding: 0;
		border: 1px solid;
		border-radius: var(--radius-piece);
		background: var(--color-surface-2);
		color: var(--color-text-faint);
		font: inherit;
		pointer-events: auto;
	}
	button.tile {
		cursor: pointer;
	}
	.tile:focus-visible,
	.place:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.tile.up-left {
		transform: translate(-10px, -10px) scale(0.6);
	}
	.tile.down-right {
		transform: translate(10px, 10px) scale(0.6);
	}
	.face {
		color: var(--color-text);
		font-size: var(--text-heading);
		font-weight: 600;
	}
	.tile.repeat {
		border-style: dashed;
	}
	.tile.repeat .face {
		color: var(--color-text-faint);
	}
	.tile.struck {
		border-style: dashed;
		border-width: 2px;
	}
	.tile.struck .face {
		color: var(--color-text-faint);
		text-decoration: line-through;
	}
	.glyph {
		position: absolute;
		top: 51px;
		left: 0;
		right: 0;
		display: flex;
		justify-content: center;
		color: var(--color-text-secondary);
	}
	.glyph :global(.type-icon) {
		color: inherit;
	}
	.mark {
		display: flex;
	}
	.tumble {
		position: absolute;
		inset: 0;
		display: none;
		color: var(--color-text-secondary);
		font-size: var(--text-heading);
		font-weight: 600;
	}
	.tumble span {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		opacity: 0;
	}

	/* ── The fall ──────────────────────────────────────────────────────────
	   Only while it runs: a skip to the end, and a second look, arrive still. The times are rollSteps'
	   (UP_MS, DOWN_MS and SHRINK_MS, passed in on .stage as --up-ms, --down-ms and --shrink-ms, so the
	   clock and these can't disagree): up and along, down, a struck pair shrinking. */
	@media (prefers-reduced-motion: no-preference) {
		.running .die,
		.running .space {
			transition: transform var(--up-ms) cubic-bezier(0.2, 0.8, 0.3, 1);
		}
		.running .die.in-against {
			transition: transform var(--down-ms) ease-in;
		}
		.running .tile,
		.running .glyph {
			transition: transform var(--shrink-ms) ease-out;
		}

		.running .tile.blank {
			animation: shake 450ms linear infinite;
			animation-delay: calc(var(--k) * -90ms);
		}
		.running .tile.blank .mark {
			display: none;
		}
		.running .tile.blank .tumble {
			display: block;
		}
		.running .tumble span {
			animation: tumble 360ms steps(1, end) infinite;
			animation-delay: calc((var(--n) - var(--k)) * 90ms - 360ms);
		}
		.running .face {
			animation: pop 110ms ease-out;
		}
		.running .space.lit {
			animation: light 500ms ease-out both;
			animation-delay: calc(var(--i) * 50ms);
		}
	}
	/* Reduced motion: the same order and pauses, each step a fade. Nothing shakes or travels. */
	@media (prefers-reduced-motion: reduce) {
		.running .face,
		.running .tile.struck,
		.running .die.in-spaces,
		.running .die.in-against,
		.running .space.lit,
		.running .space.short {
			animation: fade 120ms ease-out;
		}
	}

	@keyframes shake {
		0%,
		100% {
			transform: rotate(0deg) translateY(0);
		}
		20% {
			transform: rotate(12deg) translateY(-6px);
		}
		40% {
			transform: rotate(-9deg) translateY(0);
		}
		60% {
			transform: rotate(7deg) translateY(-4px);
		}
		80% {
			transform: rotate(-12deg) translateY(0);
		}
	}
	@keyframes tumble {
		0% {
			opacity: 1;
		}
		25%,
		100% {
			opacity: 0;
		}
	}
	@keyframes pop {
		from {
			transform: scale(1.12);
		}
	}
	@keyframes light {
		0% {
			box-shadow: 0 0 0 0 transparent;
		}
		20% {
			box-shadow: 0 0 0 4px var(--color-success);
		}
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
</style>
