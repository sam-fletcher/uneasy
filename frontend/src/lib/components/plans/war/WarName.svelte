<!--
  WarName.svelte — a war's name as a plain label.

      [barbute] otto’s war on Wren

  A treaty's byline (LawsRumors) is where it stands. The band at the top of Play and the war
  sheet's title name a war on Play, and a war's own panel says which war it is by its two
  sides (WarOpening). Same mark and colour as the band, but it is only a label, so it is not
  drawn as a control.
-->
<script lang="ts">
	import type { Plan, Player } from '#lib/api/index.js';
	import BarbuteMark from '#lib/components/shared/BarbuteMark.svelte';
	import WarNameText from './WarNameText.svelte';

	let { plan, players }: { plan: Plan; players: Player[] } = $props();
</script>

<p class="war-name">
	<BarbuteMark size={16} />
	<span><WarNameText {plan} {players} /></span>
</p>

<style>
	.war-name {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-danger);
	}
</style>
