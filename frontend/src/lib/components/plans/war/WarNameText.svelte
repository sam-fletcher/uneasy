<!--
  WarNameText.svelte — a war's name, with its players drawn by <PlayerName>.

      otto’s war on Wren          otto’s war on Wren and others          otto’s war

  The same words as `warName` (warText.ts), which stays for plain text. The
  names are in their players' colours, as any name in a heading or a label is;
  inside the war band, which is a button, the control's colour wins by
  inheritance (inlineText.css), so the band stays red.
-->
<script lang="ts">
	import type { Plan, Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { warParties } from '#lib/war/warText.js';

	let { plan, players }: { plan: Plan; players: Player[] } = $props();

	const parties = $derived(warParties(plan));
</script>

<PlayerName {players} id={parties.declarerID} />’s war{#if parties.enemyID != null}{' '}on <PlayerName
		{players}
		id={parties.enemyID}
	/>{#if parties.andOthers}{' '}and others{/if}{/if}
