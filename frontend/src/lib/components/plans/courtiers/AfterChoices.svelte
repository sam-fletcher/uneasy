<!-- Courtiers/AfterChoices.svelte
  Resolve, once the choice is committed (or the fair trade was accepted): the sub-step the
  choice left owed — the messy break (a make) or the riposte (a mar) — or nothing.

  The make/mar choice (and any messy/riposte sub-step) is the last action: the server
  resolves the plan automatically once nothing remains, so there's no manual "Complete"
  step. The closing note only shows in the brief window before the resolved state arrives.
-->
<script lang="ts">
	import type { Plan } from '#lib/api/index.js';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';
	import MessyBreak from './MessyBreak.svelte';
	import Riposte from './Riposte.svelte';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: CourtiersScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();
</script>

{#if scene.messyRequired && !scene.messyDone}
	<MessyBreak {ctx} {plan} {scene} />
{:else if scene.ripostePending}
	<Riposte {ctx} {plan} {scene} bind:error />
{:else}
	<p class="ft-prompt muted">Resolving…</p>
{/if}
