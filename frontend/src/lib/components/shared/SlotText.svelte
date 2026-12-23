<!--
  SlotText.svelte — a sentence kept as one string, with the players in it drawn by
  <PlayerName>.

  Some wording is built away from the markup, in a plain .ts file the panels share
  (the Make Demands option lines in lib/plans/buffets.ts), and a component can't go
  inside a string. Such a function writes a slot where each name goes, `{target}`,
  and the caller says who each slot is:

      <SlotText text={demandOptionLine(opt, type, TARGET_SLOT)}
                {players} ids={{ target: targetPlan.preparer_id }} />

  The name is drawn like any name in a sentence (the style guide's "Inline text"):
  in the player's colour, no shape, and the control's colour inside a button or chip.
  `{p12}` is player 12, for a builder that takes a `nameOf(id)` (slotText.ts), and `{a7}`
  is asset 7, drawn italic (pass `assets`). A `{…}` that is none of these is left as
  written, and a slot whose id is null reads as an unknown player. `reader` makes
  every player slot a fact that reads "you" to the player it names (PlayerName).
-->
<script lang="ts">
	import type { Asset, Player } from '#lib/api/index.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { splitSlots } from '#lib/slotText.js';

	interface Props {
		text: string;
		players: Player[];
		/** Who the `{a7}` asset slots name. */
		assets?: Pick<Asset, 'id' | 'name'>[];
		/** Slot name → the player who fills it. `{p12}` slots need no entry. */
		ids?: Record<string, number | null>;
		reader?: boolean;
	}

	const { text, players, assets = [], ids = {}, reader = false }: Props = $props();

	const parts = $derived(splitSlots(text, ids));
</script>

{#each parts as part, i (i)}{#if 'text' in part}{part.text}{:else if 'assetID' in part}<AssetName
			{assets}
			id={part.assetID}
		/>{:else}<PlayerName
			{players}
			id={part.playerID}
			{reader}
			possessive={part.possessive}
			start={part.start}
		/>{/if}{/each}
