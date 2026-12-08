<!-- MarginaliaRow.svelte
  The Prologue's off-turn suggestion: "N of your assets need marginalia".
  Title only, no subtitle: it sits under the "While you wait" step heading
  (PrologueView), which already says what the row is for. Shown to a player who
  is not up, so it is an invitation, not a warning. It wears the note sheet (LogMark's marginalia), not
  the tear the Closing stage's at-risk row wears (ClosingStage's tearGlyph): the
  owner's ruling of 2026-12-08. Its own component so the render test can reach
  it: PrologueView only draws this row after its onMount fetch, which a server
  render never runs.
-->
<script lang="ts">
	import ChecklistRow from '#lib/components/shared/ChecklistRow.svelte';
	import LogMark from '#lib/components/LogMark.svelte';

	interface Props {
		/** The viewer's assets that are one tear from destruction (≥ 1). */
		count: number;
		/** Opens the retinue, where the marginalia are filled in. */
		onOpen?: () => void;
	}

	let { count, onOpen }: Props = $props();
</script>

{#snippet noteGlyph()}
	<!-- LogMark fills whatever box it is given, so the box is here: 16px, the
	     size ChecklistRow's glyph slot draws every other row's mark at. -->
	<span class="marginalia-mark"><LogMark family="marginalia" /></span>
{/snippet}

<ChecklistRow
	title={count === 1 ? '1 of your assets needs marginalia' : `${count} of your assets need marginalia`}
	action="navigate"
	onSelect={() => onOpen?.()}
	glyph={noteGlyph}
/>

<style>
	.marginalia-mark {
		display: block;
		width: 16px;
		height: 16px;
	}
</style>
