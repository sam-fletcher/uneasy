<!--
  DemandCard.svelte — the card every red demand hand opens (owner, 2026-12-19, docs/decisions/
  screen-anatomy/a-demand-on-someone-elses-plan.md, "Every hand opens the same card"):

      ☞ sol's demand
      ─────────────────────────────────────
      Choices after the roll        ravi
      Keeps the assets              sol
      Leverage on the roll          ravi
      The target                    sol

  The same four rows as the open finished line (DemandRows), and no sentence: "Keeps the assets ·
  sol" already says where an asset goes. A record, so it is third person on every screen (design
  principle 10). It reads the table's plans live (PeekLayer finds the demand), so a draw that moves
  or a plan that is gone takes the card with it.
-->
<script lang="ts">
	import './peekCard.css';
	import type { Player } from '#lib/api/index.js';
	import DemandHandMark from '#lib/components/shared/DemandHandMark.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import DemandRows from '#lib/components/plans/demand/DemandRows.svelte';
	import type { DemandLineFacts } from '#lib/components/plans/demand/demandLine.js';

	/** `maxHeight`: where PeekLayer caps the card when it fits neither side of its hand. */
	const {
		facts,
		players,
		maxHeight = null,
	}: { facts: DemandLineFacts; players: Player[]; maxHeight?: number | null } = $props();
</script>

<div class="peek-card" style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<h3 class="head" data-peek-title>
		<DemandHandMark size={16} /><span><PlayerName {players} id={facts.demanderID} />'s demand</span>
	</h3>
	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		<DemandRows {facts} {players} />
	</div>
</div>

<style>
	.head {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		padding: var(--space-3) var(--space-3) var(--space-2);
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-body);
		font-weight: 400;
	}
	.body {
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-3);
	}
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
</style>
