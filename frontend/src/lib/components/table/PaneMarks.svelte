<!--
  PaneMarks.svelte — the mark a pane's tab or column name carries, on the label's
  top-right corner. Render it inside the label's `position: relative` span.

  Two marks, each with one meaning (docs/style/components/player-row.md "Marks"):
      the red badge   on Play: it is YOUR move. It stays until you act. Only ever
                      you: someone is almost always on the clock, so lighting it
                      for anyone would say nothing. (The gold clock that used to
                      sit here stays on the chips, rosters and the profile, where
                      it answers "who is the game waiting on?".)
      the blue dot    on Public Record and Chat: something is new since you looked.
      the red badge   on Chat too, in the dot's place, while an unread message pings
                      you (owner, 2026-12-05): red says "something needs you".

  Pictures, not counts: the lists hold their own totals and the chat's divider
  holds its unread count. The tab and the column name both render this, so the
  two can't disagree.
-->
<script lang="ts">
	import CornerMark from '#lib/components/shared/CornerMark.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import type { PaneId, PaneMark } from './panes';

	interface Props {
		pane: PaneId;
		/** Falsy for no mark; true for the pane's usual one; 'mention' and 'unsent' for Chat's red one. */
		marked: PaneMark;
	}

	const { pane, marked }: Props = $props();
</script>

{#if marked}
	{#if pane === 'play'}
		<CornerMark tone="act" label="your move" />
	{:else if pane === 'record'}
		<NewDot corner label="new laws or rumors" />
	{:else if marked === 'mention'}
		<CornerMark tone="act" label="you were mentioned" />
	{:else if marked === 'unsent'}
		<CornerMark tone="act" label="a message may not have been sent" />
	{:else}
		<NewDot corner label="new messages" />
	{/if}
{/if}
