<!-- duel/BoutExplainer.svelte
  "How a bout works": a shut explainer row beside "What can happen?", in the
  owner's own wording (2026-11-29), under small headings. The opening paragraph
  has none. It avoids "initiative", and "stake" appears only as a verb. The
  owner wrote "takes all 4 dice" for a tie; it reads "all of those dice too"
  because two ties in a row put six dice in play.

  Rules it states: the bout and its tie (book p.60); a tie on the last bout
  loses its dice (RULINGS, Propose Duel); the preparer rolls the dice they won
  and the opponent's won dice interfere (the final roll: the dice panel draws the
  roll, and RollPhase carries the take after it).
-->
<script lang="ts">
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';

	/** The plan's id: the body's DOM id is unique per duel, in case two panels ever render at once. */
	let { planID, open = false }: { planID: number; open?: boolean } = $props();
</script>

<HelpDisclosure title="How a bout works" id={`duel-bout-help-${planID}`} defaultOpen={open}>
	<p class="lede">
		You take turns starting each bout. When you start a bout, you stake one of your assets and declare if you think its
		die will be higher or lower than your opponent's choice. The opponent then responds with their own choice of asset.
	</p>
	<p class="head">Winning a bout</p>
	<p class="text">Both dice are shown. If you were right, you win and take both dice for later.</p>
	<p class="head">Ties</p>
	<p class="text">
		If both dice are equal, they're set aside. The winner of the next bout takes all of those dice too. If the last bout
		ties, the dice are lost.
	</p>
	<p class="head">The End</p>
	<p class="text">
		When either player runs out of assets, the bouts end. The preparer rolls for a Make with the dice they won, and the
		opponent's won dice interfere with the roll.
	</p>
</HelpDisclosure>

<style>
	/* The body is HelpDisclosure's flex column with a gap; these are the prose in it, no
	   margins of their own. Reference reads at body size here, so it is secondary under
	   semibold headings of the same size. */
	.lede,
	.text {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}
	.head {
		margin: var(--space-3) 0 0;
		font-size: var(--text-body);
		font-weight: 600;
		color: var(--color-text);
	}
</style>
