<!-- ChoicesApplied.svelte
  Shared "Choices applied:" summary for plans whose make/mar resolution is a
  repeatable pick from a fixed option list (Seek Answers, Spread Rumors,
  Chronicle Histories, …). Renders a labelled bullet list of each option that
  was picked, with its count. Panels with bespoke completion text (e.g.
  Propose Decree's "Law enacted.", which now labels its law quote) keep their own —
  this is only for the option-count shape.
-->
<script lang="ts">
	/** `summary` is a viewer-neutral wording for options whose `label` speaks to
	 * the picker in the second person ("Hide yourself…"): this list is shown to
	 * everyone, including players who didn't make the pick. */
	import type { Asset, Player } from '#lib/api/index.js';
	import SlotText from '#lib/components/shared/SlotText.svelte';

	interface Option {
		key: string;
		label: string;
		summary?: string;
	}
	interface Props {
		/** The applied choice keys (resolution_data.make_mar_choices → option). */
		choices: string[];
		/** The plan's option catalogue, in display order. */
		options: readonly Option[];
		/** Heading above the list. */
		label?: string;
		/** With these, a `{p12}` / `{a7}` slot in an option's wording is drawn as that player or
		 *  asset (lib/slotText.ts); without them the text is shown as written. */
		players?: Player[];
		assets?: Pick<Asset, 'id' | 'name'>[];
	}
	let { choices, options, label = 'Choices applied:', players = [], assets = [] }: Props = $props();

	const applied = $derived(
		options
			.map((o) => ({ key: o.key, label: o.summary ?? o.label, count: choices.filter((c) => c === o.key).length }))
			.filter((o) => o.count > 0),
	);
</script>

{#if applied.length > 0}
	<div class="choices-summary">
		<p class="choices-summary-label">{label}</p>
		<ul class="choices-summary-list">
			{#each applied as entry (entry.key)}
				<li><SlotText text={entry.label} {players} {assets} /> × {entry.count}</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	.choices-summary {
		margin: 0;
	}
	.choices-summary-label {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.choices-summary-list {
		margin: var(--space-1) 0 0 var(--space-4);
		padding: 0;
		list-style: disc;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.choices-summary-list li {
		margin: var(--space-1) 0;
	}
</style>
