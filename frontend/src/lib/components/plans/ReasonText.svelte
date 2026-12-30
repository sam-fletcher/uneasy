<!-- ReasonText.svelte
  The one plain sentence a faint plan row opens on: why this plan can't be
  picked. The wording is lib/plans/planRows.ts (reasonParts); this only draws it, with
  each player's name in their colour (PlayerName) and everything else as text.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import type { ReasonPart } from '#lib/plans/planRows.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	interface Props {
		parts: ReasonPart[];
		players: Player[];
	}
	const { parts, players }: Props = $props();
</script>

<p class="reason">
	{#each parts as part, i (i)}{#if typeof part === 'string'}{part}{:else}<PlayerName
				{players}
				id={part.playerID}
			/>{/if}{/each}
</p>

<style>
	.reason {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
</style>
