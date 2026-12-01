<!--
  PaneMarks.svelte — the mark a pane's tab or column name carries, on the label's
  top-right corner. Render it inside the label's `position: relative` span.

  Two marks, each with one meaning (docs/STYLE_GUIDE.md "Marks"):
      the red badge   on Play: it is YOUR move. It stays until you act. Only ever
                      you: someone is almost always on the clock, so lighting it
                      for anyone would say nothing. (The gold clock that used to
                      sit here stays on the chips, rosters and the profile, where
                      it answers "who is the game waiting on?".)
      the blue dot    on Public Record and Chat: something is new since you looked.

  Pictures, not counts: the lists hold their own totals and the chat's divider
  holds its unread count. The tab and the column name both render this, so the
  two can't disagree.
-->
<script lang="ts">
	import CornerMark from '$lib/components/shared/CornerMark.svelte';
	import NewDot from '$lib/components/shared/NewDot.svelte';
	import type { PaneId } from './panes';

	interface Props {
		pane: PaneId;
		/** True when this pane has its mark to show. */
		marked: boolean;
	}

	const { pane, marked }: Props = $props();
</script>

{#if marked}
	{#if pane === 'play'}
		<CornerMark tone="act" label="your move" />
	{:else if pane === 'record'}
		<NewDot corner label="new laws or rumors" />
	{:else}
		<NewDot corner label="new messages" />
	{/if}
{/if}
