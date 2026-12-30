<!--
  TrackCard.svelte — the card a track's heading on the Rankings sheet opens: the four plans that
  track's rank governs (owner, 2026-12-14; DECISIONS "Screen anatomy" > "Concepts where they're
  met"). The heading presses as an asset's name does, since a "?" beside KNOWLEDGE doesn't fit
  its column at 360px.

      KNOWLEDGE PLANS
      Make Introductions
      Seek Answers
      Chronicle Histories
      Clandestinely Liaise

  The names and their order are the plan sheet's own (PLAN_SHORT, TRACK_ORDER), as Help's Plans
  tab reads them, so the three can't drift apart. Nothing in here opens another peek.
-->
<script lang="ts">
	import './peekCard.css';
	import type { RankingCategory } from '#lib/api/index.js';
	import { PLAN_SHORT, TRACK_ORDER } from '#lib/components/plans/shared.js';
	import { TRACK_LABEL } from '#lib/plans/planRows.js';

	/** `maxHeight`: where PeekLayer caps the card when it fits neither above nor below its heading
	 *  (a short landscape phone); it then scrolls, so it never runs over the heading. */
	const { track, maxHeight = null }: { track: RankingCategory; maxHeight?: number | null } = $props();

	const uid = $props.id();
</script>

<div class="peek-card track-card" style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		<section aria-labelledby="{uid}-head">
			<h3 class="head" id="{uid}-head">{TRACK_LABEL[track]} plans</h3>
			<ul class="plans">
				{#each TRACK_ORDER[track] as pt (pt)}
					<li>{PLAN_SHORT[pt]}</li>
				{/each}
			</ul>
		</section>
	</div>
</div>

<style>
	.body {
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0 var(--space-3) var(--space-3);
	}
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	/* The record card's heading: the label voice in deep gold over a hairline. */
	.head {
		margin: 0 calc(-1 * var(--space-3));
		padding: var(--space-3) var(--space-3) var(--space-2);
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text-gold);
		font-size: var(--text-label);
		font-weight: 400;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.plans {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: var(--space-2) 0 var(--space-1);
		list-style: none;
	}
</style>
