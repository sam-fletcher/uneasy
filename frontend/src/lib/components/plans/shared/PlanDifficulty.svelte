<!-- shared/PlanDifficulty.svelte
  A plan's rank and difficulty piece (DifficultyPiece), drawn the same way in every plan
  that rolls. Each panel puts this in the open step before the dice land, so the table can
  see how hard the roll is, and what sets it, while it decides whether to help or interfere.

  What the number is, and what it is made of, is worked out in lib/plans/difficulty.ts from
  state every player holds, so a watcher's piece is the actor's (but for the gap's "you", which a
  copy names: design principle 10). It draws nothing for a plan
  that never rolls, or when what it reads isn't on this client yet.
-->
<script lang="ts">
	import '../planPanel.css';
	import type { Plan } from '#lib/api/index.js';
	import { planDifficulty } from '#lib/plans/difficulty.js';
	import { readerOf } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import DifficultyPiece from './DifficultyPiece.svelte';

	let {
		plan,
		ctx,
		invokedCount,
	}: {
		plan: Plan;
		ctx: PlanContext;
		/** Chronicle Histories: the artifacts the preparer has ticked so far. */
		invokedCount?: number;
	} = $props();

	const view = $derived(
		planDifficulty(
			plan,
			{
				plans: ctx.plans,
				assets: ctx.assets,
				rankings: ctx.rankings,
				activeRoll: ctx.activeRoll,
			},
			{ invokedCount },
		),
	);
</script>

{#if view}
	<div class="choices-section">
		<DifficultyPiece {view} players={ctx.players} readerID={readerOf(ctx)} />
	</div>
{/if}
