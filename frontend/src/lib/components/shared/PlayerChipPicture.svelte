<!-- PlayerChipPicture.svelte
  A picture of a chip in the player row (table/PlayerRow.svelte): the player's shape and name in their colour,
  in the compact chip, with none of the row's marks (no clock, no badge, no dot). Help draws it beside the
  sentence that says a player's retinue opens from their name, so a reader can match the words to the row
  under the title bar.

  WHY (owner, 2026-12-12): a playtester didn't realise the chips were tappable, so couldn't find their main
  character or retinue. That amends "Help explains the game, not the app", which had listed the player chips
  among the pieces that need no sentence.

  A picture, not a control: it is a span, it takes no pointer (so the chip's hover border never says
  "press me"), and it reads to a screen reader as an image named for the chip. Help's examples are the app's
  own components fed data, never drawings of them (HelpContent), which is why this reuses chip.css and
  PlayerName rather than redrawing either.
-->
<script lang="ts">
	import '#lib/components/shared/chip.css';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Player } from '#lib/api/index.js';

	interface Props {
		player: Player;
		/** The words on the chip: "You" for the viewer's own, as the row writes it. */
		name?: string;
	}

	const { player, name = player.display_name }: Props = $props();
</script>

<span class="chip compact chip-picture" role="img" aria-label={`the ${name} chip`}>
	<PlayerName {player} {name} label fixed />
</span>

<style>
	.chip-picture {
		/* In a line of text: centred on the words beside it, and no wider than its name. */
		vertical-align: middle;
		pointer-events: none;
		cursor: default;
	}
</style>
