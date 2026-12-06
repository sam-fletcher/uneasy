<!-- shared/BuffetTabs.svelte
  The tabs and the open tab's list of a "What can happen?" reference: what Buffet
  holds inside its HelpDisclosure, without the row. Extracted (owner, 2026-12-04)
  so the Shake-Up's one explainer can hold the same tabs under its own disclosure:
  its one token line sits above the tabs there, once, and its tabs hold only lists.
  Buffet renders this unchanged inside its own row.

  A tab's optional `always` line is drawn above that tab's list here. A tab with
  only `always` (no opts) renders just that line (e.g. the festivity opt-out tab).
  The reference is plain text: the tabs are chips, and only the things you press
  have boxes.
-->
<script lang="ts">
	import '#lib/components/shared/chip.css';
	import type { Asset, Player } from '#lib/api/index.js';
	import SlotText from '#lib/components/shared/SlotText.svelte';

	export type BuffetOpt = { key: string; label: string; desc?: string };
	export type BuffetTab = {
		key: string;
		label: string;
		always?: string;
		intro?: string;
		opts?: BuffetOpt[];
	};

	let {
		tabs,
		defaultTab = '',
		slots,
	}: {
		tabs: BuffetTab[];
		defaultTab?: string;
		/** For tabs whose text has `{name}` slots (buffets.ts): who fills each, so the
		 *  names are drawn by <PlayerName>. Without it the text is shown as written. */
		slots?: { players: Player[]; assets?: Pick<Asset, 'id' | 'name'>[]; ids?: Record<string, number | null> };
	} = $props();

	// `defaultTab` seeds the component's own (uncontrolled) state once on mount.
	// svelte-ignore state_referenced_locally
	let active = $state(defaultTab || tabs[0]?.key || '');
	const current = $derived(tabs.find((t) => t.key === active) ?? tabs[0]);
</script>

{#snippet words(text: string)}
	{#if slots}<SlotText {text} players={slots.players} assets={slots.assets} ids={slots.ids} />{:else}{text}{/if}
{/snippet}

<div class="buffet-body">
	<div class="buffet-tabs" role="tablist">
		{#each tabs as t (t.key)}
			<button
				type="button"
				class="chip compact buffet-tab"
				class:selected={active === t.key}
				role="tab"
				data-reads
				aria-selected={active === t.key}
				onclick={() => (active = t.key)}
			>
				{t.label}
			</button>
		{/each}
	</div>

	<div class="buffet-pane">
		{#if current?.always}
			<p class="choices-note buffet-always">{@render words(current.always)}</p>
		{/if}
		{#if current?.opts && current.opts.length > 0}
			{#if current.intro}
				<p class="choices-note">{@render words(current.intro)}</p>
			{/if}
			<ul class="buffet-list">
				{#each current.opts as o (o.key)}
					<li>
						{@render words(o.label)}{#if o.desc}{' '}<span class="muted">{@render words(o.desc)}</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>

<style>
	/* What the row (Buffet's HelpDisclosure, or the Shake-Up's explainer) holds: the tabs
	   and the open tab's pane. */
	.buffet-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.buffet-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.buffet-tab {
		flex: 1 1 0;
	}
	.buffet-pane {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.buffet-always {
		margin: 0;
		color: var(--color-text);
	}
	.buffet-list {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
	}
	.buffet-list li {
		margin: var(--space-1) 0;
	}
</style>
