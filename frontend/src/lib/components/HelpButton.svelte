<!--
  Self-contained "?" button + How to play panel. Drop in anywhere (site
  header, a page's own corner) — it owns its open state and needs no props
  (other surfaces open it through openHelp() in #lib/sheets/helpPanel.svelte).

  Its sheets rise over whatever column the surrounding page provides
  (#lib/sheets/sheetHost): on the table page that is Play (or the left column when
  there are two), so Help never darkens the chat. With no host they cover the
  viewport.

  Help is the one sheet that may open over another (the claim sheet, a retinue):
  a "?" mark inside it calls openHelp(tab). So its sheets sit on the top layer
  (`above`), and rise over the column the sheet under them covers: a mark inside
  a screen-wide sheet passes that sheet's host with the request.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import '#lib/components/shared/modalShell.css';
	import RetinueSheet from './RetinueSheet.svelte';
	import HelpContent from './HelpContent.svelte';
	import HelpGlyph from './HelpGlyph.svelte';
	import FeedbackForm from './FeedbackForm.svelte';
	import { helpPanel, answerHelpRing, type HelpTab } from '#lib/sheets/helpPanel.svelte.js';
	import { provideSheetHost, useSheetHost, type SheetHost } from '#lib/sheets/sheetHost.js';

	// gameId/route/phase: in-game context to auto-attach to feedback sent from
	// here. Callers outside a table (the logged-out entry screen, the global
	// layout header) simply omit them.
	// atEdge: the table's title bar runs the button's 44px box to the screen's
	// right edge and pins the icon the screen gutter in from it; elsewhere the
	// icon stays centred in its box.
	let {
		gameId,
		route,
		phase,
		atEdge = false,
	}: { gameId?: string; route?: string; phase?: string; atEdge?: boolean } = $props();

	let open = $state(false);
	let feedbackOpen = $state(false);
	// The tab Help opens on, and the column it covers when a request named one.
	// Only read while the sheet is open, and only set as it opens.
	let tab = $state<HelpTab>('goal');
	let hostOverride = $state<SheetHost | undefined>(undefined);

	// The sheets cover the page's column unless a request named another.
	const pageHost = useSheetHost();
	provideSheetHost(() => (hostOverride ? hostOverride() : (pageHost?.() ?? null)));

	// Other surfaces (the lobby's "Skim the basic rules" row) open this same
	// sheet through openHelp(). Start from the current count so a request made
	// before this mounted doesn't pop the sheet open on arrival.
	let seenRequests = helpPanel.requests;
	$effect(() => {
		const requests = helpPanel.requests;
		const answer = answerHelpRing({ open: untrack(() => open), seen: seenRequests }, requests);
		seenRequests = answer.seen;
		if (!answer.opened) return;
		const { tab: asked, host } = helpPanel.request;
		tab = asked;
		hostOverride = host;
		open = true;
	});

	function openFromButton() {
		tab = 'goal';
		hostOverride = undefined;
		open = true;
	}
</script>

<button
	type="button"
	class={['help-button', { 'at-edge': atEdge }]}
	onclick={openFromButton}
	aria-label="How to play & feedback"
>
	<HelpGlyph size={20} />
</button>

<RetinueSheet {open} above onClose={() => (open = false)}>
	<div class="help-sheet">
		<h3 class="sheet-title">How to play</h3>
		<HelpContent
			{tab}
			onFeedback={() => {
				open = false;
				feedbackOpen = true;
			}}
		/>
	</div>
</RetinueSheet>

<!-- Separate sheet, not nested inside the one above (see decision 10 in
     adr/FEEDBACK_AND_RESET_PLAN.md) — HelpContent's trigger closes `open`
     before this one opens. -->
<RetinueSheet open={feedbackOpen} above onClose={() => (feedbackOpen = false)}>
	<div class="help-sheet">
		<h3 class="sheet-title">Send feedback</h3>
		<FeedbackForm {gameId} {route} {phase} />
	</div>
</RetinueSheet>

<style>
	.help-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		height: var(--size-tap);
		flex-shrink: 0;
		padding: 0;
		color: var(--color-text-secondary);
		background: none;
		border: none;
		border-radius: var(--radius-control);
		cursor: pointer;
	}
	/* box-sizing is explicit: the button's default is border-box already, but the
	   padding must not widen the 44px box. */
	.help-button.at-edge {
		box-sizing: border-box;
		justify-content: flex-end;
		padding-right: var(--layout-gutter);
	}
	/* The box runs to the screen's edge, where an outside ring would be clipped. */
	.help-button.at-edge:focus-visible {
		outline-offset: -2px;
	}
	.help-button:hover {
		color: var(--color-text);
		background: var(--color-surface);
	}
	.help-button:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
</style>
