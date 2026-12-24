<!-- Demand/DemandHandBeside.svelte
  A pick or a step's heading with the red demand hand beside it: `children` is the pick (a stepper
  row, an option card, a button, a sub-heading) and the hand sits after it, in the same row, never
  inside it (owner, 2026-12-19: "beside an option's button or card"; a control inside a button is not
  reliably reachable by a screen reader).

  With no hand to draw (no finished demand, or the preparer is the keeper) it draws `children` alone,
  with no wrapper: a plan with no demand is exactly as it was. With one, the row is `children`
  (taking the width the hand leaves, or only its own when it is a step's heading) and the hand, centred on it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Plan, Player } from '#lib/api/index.js';
	import DemandHand from './DemandHand.svelte';
	import { demandHandFor } from './demandHand';
	import type { AssetGainKey } from './assetGains';

	let {
		plan,
		plans,
		players,
		gain,
		claim,
		secondPlace = false,
		children,
	}: {
		plan: Plan;
		plans: Plan[];
		players: Player[];
		/** The table entry (assetGains.ts) that says this pick gives the preparer an asset. */
		gain: AssetGainKey;
		/** A duel's claim step: which way the duel went (keptDemand). */
		claim?: 'make' | 'mar';
		/** The step is not one of `plan`'s own, though the demand on it still gives its assets away: a
		 *  delayed newcomer's arrival. The card's other three draws then read "N/A". */
		secondPlace?: boolean;
		children: Snippet;
	} = $props();

	const drawn = $derived(demandHandFor(plan, plans, claim) != null);
</script>

{#if drawn}
	<div class="beside">
		<div class="pick">{@render children()}</div>
		<DemandHand {plan} {plans} {players} {gain} {claim} {secondPlace} />
	</div>
{:else}
	{@render children()}
{/if}

<style>
	.beside {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.pick {
		flex: 1;
		min-width: 0;
	}
	/* In a row of buttons the pick is one that makes a move: blank space the hand's size on the other
	   side keeps the button centred, with the hand drawn or not (shared/actionButton.css). */
	:global(.form-actions) > .beside {
		padding-inline-start: calc(var(--size-tap) + var(--space-1));
	}
	/* A step's short heading takes only its own width, so the hand's box starts just after its words. */
	.pick:has(> :global(.choices-header)) {
		flex: 0 1 auto;
	}
	/* Among wrapped chips the pick and its hand take a line of their own, the chip at its own width: the
	   44px box then has blank space after it, not a gap that pushes the next chip away. */
	:global(.chip-row) > .beside {
		flex-basis: 100%;
	}
	:global(.chip-row) > .beside > .pick {
		flex: 0 1 auto;
	}
</style>
