<!--
  DiceCard.svelte — the card a tap on dice that share one place opens, on the roll's sheet (DECISIONS
  "The roll's sheet"): what happened there, then a line for each die with its face, its player and
  the asset behind it, so a tap never hides which asset was cancelled. Nothing in it presses, since
  nothing inside a peek opens another.
-->
<script lang="ts">
	import './peekCard.css';
	import type { Asset, Player } from '#lib/api/index.js';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	interface Props {
		title: string;
		dice: { id: number; face: number; playerID: number; assetID: number | null }[];
		players: Player[];
		assets: Asset[];
		/** Where PeekLayer caps the card when it fits neither side of what opened it. */
		maxHeight?: number | null;
	}

	const { title, dice, players, assets, maxHeight = null }: Props = $props();

	const assetOf = (id: number | null) => (id == null ? undefined : assets.find((a) => a.id === id));
</script>

<div class="peek-card" style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<h3 class="head" data-peek-title>{title}</h3>
	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<ul class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		{#each dice as d (d.id)}
			{const asset = $derived(assetOf(d.assetID))}
			<li>
				<span class="face">{d.face}</span>
				<PlayerName {players} id={d.playerID} label />
				{#if asset}
					<span class="from"><AssetTypeIcon type={asset.asset_type} /><AssetName name={asset.name} inControl /></span>
				{:else}
					<span class="none">no asset</span>
				{/if}
			</li>
		{/each}
	</ul>
</div>

<style>
	.head {
		flex: none;
		margin: 0;
		padding: var(--space-3) var(--space-3) var(--space-1);
		color: var(--color-text-gold);
		font-size: var(--text-small);
		font-weight: 400;
	}
	.body {
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		margin: 0;
		padding: 0 var(--space-3) var(--space-3);
		list-style: none;
	}
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-2);
		min-height: 1.5rem;
	}
	.face {
		min-width: 1ch;
		font-weight: 600;
		text-align: center;
		color: var(--color-text-secondary);
	}
	.from {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text);
	}
	.none {
		color: var(--color-text-secondary);
	}
</style>
