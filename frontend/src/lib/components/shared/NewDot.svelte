<!--
  NewDot.svelte — the blue "new" dot.

  Means one thing everywhere: new since you last looked, and it clears when you
  look. It is `--color-highlight` (blue), the colour of Mail's unread dot. The
  other half of the pair is the red badge (CornerMark tone="act"), which says
  something needs YOU and stays until you act (docs/STYLE_GUIDE.md "Marks").

  Two places, one dot:
      corner   on a door's label: the Chat and Public Record tabs and column
               names, the Record's Laws and Rumors sub-tabs, a shut chat span.
               It lays itself on the label's top-right corner (CornerMark), so
               the label's parent must be `position: relative`.
      inline   beside words, or on an entry that is itself new: a law or rumor
               you haven't seen, a profile row's "4 unread". An 8px dot.

  It is a status dot, so it is the one thing allowed to be a circle, and it always
  has words available to a screen reader. Blue is also the colour of two players;
  the dot is never drawn as a player's shape, and the shapes are never circles.

  A NUMBER never goes beside it in a tab: totals live in the lists, and the
  unread count lives in the chat's "new messages" divider.
-->
<script lang="ts">
	import CornerMark from './CornerMark.svelte';

	interface Props {
		/** What a screen reader says. */
		label?: string;
		/** Lay it on the top-right corner of the (relatively positioned) parent. */
		corner?: boolean;
	}

	const { label = 'new', corner = false }: Props = $props();
</script>

{#if corner}
	<CornerMark tone="new" {label} />
{:else}
	<span class="new-dot" role="img" aria-label={label}></span>
{/if}

<style>
	.new-dot {
		display: inline-block;
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: var(--radius-dot);
		background: var(--color-highlight);
	}
</style>
