<!--
  WatcherPingRow.svelte — "Ping me when it's my move ›", the first line of the play area above a
  watcher's copy, for a device that won't get a push (decisions: "Screen anatomy" > "Several players
  acting", 2026-12-08 "Watching and handing off"; `WH1-44`).

  An offer, not a fault: the retinue's "Reminders are off" row's shape (a tapRow with the arrow,
  RowMark), led by the notifications bell (the lobby's "Turn on notifications" row's mark) and with no
  warning mark and no orange. The bell is decorative: the words name the row. It opens the Profile's Notifications section, which
  handles every state, and never asks the browser for permission.

  The table page decides when to draw it (lib/notifications/pingMe.ts `pingRowVisible`: a copy is on screen and this
  device's push state, which the page keeps in `trackPushState`), so it appears in the same frame as
  the copy, and stays put while one step's copy hands over to the next. It lives outside every `data-watching` box and is never faded; no fade selector can reach
  it, so it carries no `data-own`.

  Its sides are the screen gutter, so the bell sits level with the heading and step below it; the
  space under it depends on the phase (`inset`, from `lib/notifications/pingMe.ts`).
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import BellGlyph from '../BellGlyph.svelte';
	import RowMark from './RowMark.svelte';
	import '#lib/components/shared/tapRow.css';

	/** Which play area the row sits above. The sides are the same in every phase, the screen gutter;
	 *  only the space under the row differs (see the style block). */
	let { inset }: { inset: 'main_event' | 'phase' } = $props();
</script>

<div class="ping-line" data-inset={inset}>
	<a class="tap-row" href={resolve('/profile#notifications')}>
		<span class="ping-glyph" aria-hidden="true"><BellGlyph size={16} /></span>
		<span class="ping-text">Ping me when it's my move</span>
		<RowMark kind="arrow" />
	</a>
</div>

<style>
	/* The sides are the screen gutter, as the heading's and the step's below it, so the bell sits on
	   their left edge in every phase. The space under the row, plus the step's own top padding below
	   it, makes the same 16px to the who-line in each phase: the main event's step starts 8px under its
	   top edge, so its row carries the other 8; the other phases' heading carries all 16. */
	.ping-line {
		flex: none;
		padding: 0 var(--layout-gutter);
	}
	.ping-line[data-inset='main_event'] {
		padding-bottom: var(--space-2);
	}

	/* The bell is drawn as ChecklistRow draws its leading mark (`.row-glyph`): a 16px box, centred, secondary
	   colour. The tapRow's own gap spaces it from the words. */
	.ping-glyph {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		color: var(--color-text-secondary);
		flex: none;
	}

	/* The words fill the row so the arrow sits at its far end (tapRow.css); the row keeps the 44px
	   floor from there. Secondary text, not the warning orange: this is an offer. */
	.ping-text {
		flex: 1;
		min-width: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
