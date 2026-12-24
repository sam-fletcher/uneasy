<!-- Demand/DemandHand.svelte
  The red hand beside a pick or step that gives the preparer an asset a "keep assets" winner now
  receives (owner, 2026-12-19, "A red hand button sits beside…"). It draws nothing when no demand
  redirects what the pick gives (`keptDemand`, which may be a demand on another plan: a festival
  duel's): a plan with no hand is exactly as it was.

  `gain` is a key of the table in assetGains.ts whose entry says the pick gives the preparer an
  asset, and only such a key type-checks: a pick the table says gives nothing cannot be given a hand.
  It sits beside the pick's control, never inside it, and opening the card never picks anything. It is
  drawn from every seat that sees the step, a watcher's copy included, since it only reads.
-->
<script lang="ts">
	import type { Plan, Player } from '#lib/api/index.js';
	import DemandHandButton from '#lib/components/shared/DemandHandButton.svelte';
	import { demandHandFor } from './demandHand';
	import type { AssetGainKey } from './assetGains';

	let {
		plan,
		plans,
		players,
		gain,
		claim,
		secondPlace = false,
	}: {
		/** The plan the pick is on. */
		plan: Plan;
		plans: Plan[];
		players: Player[];
		gain: AssetGainKey;
		/** A duel's claim step: which way the duel went (keptDemand). */
		claim?: 'make' | 'mar';
		/** The step is not one of `plan`'s own, though the demand on it still gives its assets away: a
		 *  delayed newcomer's arrival. The card's other three draws then read "N/A". */
		secondPlace?: boolean;
	} = $props();

	const hand = $derived(demandHandFor(plan, plans, claim));
	const demander = $derived(players.find((p) => p.id === hand?.demanderID)?.display_name ?? 'the Make Demands winner');
</script>

{#if hand}
	<span class="hand-slot" data-gain={gain}>
		<DemandHandButton planID={hand.planID} handPlanID={secondPlace ? null : plan.id} {demander} />
	</span>
{/if}

<style>
	/* The slot is as tall as the row and takes the tap box's width only; the button is centred on it and
	   hangs out above and below a short row without growing it (the HelpMark rule). */
	.hand-slot {
		position: relative;
		flex: none;
		align-self: stretch;
		width: var(--size-tap);
	}
</style>
