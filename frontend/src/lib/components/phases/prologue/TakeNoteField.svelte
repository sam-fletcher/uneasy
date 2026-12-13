<!--
  TakeNoteField.svelte — the taker's question on a claim sheet's take step, its box and its
  hint: why does this tile let you take that asset from them?

  The question and hint are spans beside the textarea, tied to it with aria-labelledby and
  aria-describedby, not words inside a <label>: the asset's name in both opens its peek, and a
  press inside a label would also focus the box (DECISIONS "Asset peeks").
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Player } from '#lib/api/index.js';
	import type { Taken } from '#lib/prologue/claimSheet.svelte.js';
	import type { takeQuestionTile } from '#lib/prologue/takeQuestion.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	interface Props {
		/** The tile as the question names it (prologue/takeQuestion.ts). */
		tile: ReturnType<typeof takeQuestionTile>;
		/** The asset the take takes; null when its holder's asset didn't resolve. */
		asset: Taken | null;
		holder: Player | null;
		/** The note (bound): it lives in the claim sheet's slot, which outlives this. */
		note: string;
		disabled?: boolean;
	}

	let { tile, asset, holder, note = $bindable(), disabled = false }: Props = $props();

	const uid = $props.id();
</script>

<RecordField left>
	<div class="field">
		<span class="note-prompt" id="{uid}-question">
			Why does {#if tile.frame}{tile.frame}{' '}{/if}<span class="note-tile">{tile.tile}</span> let you take
			{#if asset}<AssetName name={asset.name} id={asset.id} />{:else}it{/if}
			{#if holder}from <PlayerName player={holder} label />{/if}?
		</span>
		<textarea
			rows="2"
			bind:value={note}
			{disabled}
			maxlength={TEXT_LIMITS.MARGINALIA}
			aria-labelledby="{uid}-question"
			aria-describedby={asset ? `${uid}-hint` : undefined}></textarea>
	</div>
	{#snippet hint()}
		{#if asset}
			<span class="hint" id="{uid}-hint">Adds 1 marginalia to <AssetName name={asset.name} id={asset.id} />.</span>
		{/if}
	{/snippet}
</RecordField>

<style>
	/* What app.css gives a <label>, which this would be if it held no name to press. */
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		text-wrap: balance;
	}
	.hint {
		font-size: var(--text-label);
		color: var(--color-text-secondary);
	}
	.note-prompt {
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.4;
	}
	/* The tile's part of the question, in the gold the sheet's own title uses, so its capitals read
	   as a name. Roman and in the sentence's size: the taken asset beside it is italic. */
	.note-tile {
		color: var(--color-text-gold);
	}
	textarea {
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		padding: var(--space-2);
		font-size: var(--text-body);
		font-family: inherit;
	}
</style>
