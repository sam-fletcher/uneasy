<!--
	ChatHeader.svelte — the line over the chat: the column's name from three columns up, the
	"Hide edits" switch and the row that opens the Tones sheet. It holds no state.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import FlagGlyph from '#lib/components/FlagGlyph.svelte';
	import PaneName from '#lib/components/table/PaneName.svelte';
	import type { PaneMark } from '#lib/components/table/panes.js';

	interface Props {
		/** Start with the pane's name (from three columns up, where no tab names it). */
		showName: boolean;
		/** The mark the name wears, as the Chat tab would. */
		marked: PaneMark;
		hideEdits: boolean;
		onToggleHideEdits: () => void;
		tonesSetCount: number;
		tonesNew: boolean;
		onOpenTones: () => void;
	}

	const { showName, marked, hideEdits, onToggleHideEdits, tonesSetCount, tonesNew, onOpenTones }: Props = $props();
</script>

<header class="panel-header">
	{#if showName}
		<PaneName pane="chat" {marked} />
	{/if}
	<!-- Two halves and, from three columns up, the column's name before them.
	     On a phone there is no heading: the tab already says "Chat". The switch
	     is on the left, where a thumb rests; Tones are reference for what is
	     said, so they sit where it is said, as the same half-width › row that
	     Laws and Rumors are in the closing recap. The count is bare ("Tones 0"
	     when none are set): the row said "Tones · 0 set" until the owner
	     ruled the word out (2026-12-04, after 2026-11-26's wording). -->
	<label class="hide-edits-toggle" title="Hide edits and no-op notices">
		<input type="checkbox" role="switch" checked={hideEdits} onchange={onToggleHideEdits} />
		<span>Hide edits</span>
	</label>
	<button type="button" class="tap-row tones-row" aria-haspopup="dialog" onclick={onOpenTones}>
		<span class="tones-mark" aria-hidden="true"><FlagGlyph size={18} /></span>
		<span class="tones-word">
			<span class="tones-label">
				Tones{#if tonesNew}<NewDot corner label="Tones changed" />{/if}
			</span>
		</span>
		<span class="tones-count">{tonesSetCount}</span>
		<RowMark kind="arrow" />
	</button>
</header>

<style>
	/* One line: the column's name (from three columns up), then two halves: the
	   switch on the left and the Tones row on the right. 52px tall like the other
	   two columns' name bars, so the three line up. */
	.panel-header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--layout-column-head);
		padding: 0 var(--space-2);
		border-bottom: 1px solid var(--color-border);
		flex-shrink: 0;
	}

	/* "Hide edits" is a switch, not a checkbox: it is on or off, and it acts at
	   once. The whole label is the 44px tap target. The input is the switch itself
	   (appearance: none) so there is one control, one focus ring, and a screen
	   reader hears "Hide edits, switch, on". */
	.hide-edits-toggle {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--size-tap);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	/* Tones is the closing recap's Laws/Rumors row (StandingsRecap): a mark, the
	   word, the count, then the › that says it opens a sheet. Half the line. The
	   header already draws the rule under both halves, so the row's own hairline
	   goes. */
	.tones-row {
		flex: 1;
		min-width: 0;
		border-bottom: 0;
	}
	.tones-mark {
		display: flex;
		flex: none;
		color: var(--color-text-secondary);
	}
	.tones-word {
		flex: 1;
		min-width: 0;
		font-size: var(--text-body);
		color: var(--color-text);
	}
	/* The dot pins to the word, not to the stretched cell around it. */
	.tones-label {
		position: relative;
		display: inline-block;
	}
	.tones-count {
		font-size: var(--text-body);
		color: var(--color-text-secondary);
	}

	.hide-edits-toggle input {
		appearance: none;
		position: relative;
		flex: none;
		width: 40px;
		height: 24px;
		margin: 0;
		box-sizing: border-box;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-chip);
		background: var(--color-surface);
		cursor: pointer;
	}
	.hide-edits-toggle input::before {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: var(--radius-chip);
		background: var(--color-text-secondary);
		transition: transform 0.15s ease;
	}
	/* On is a pick, so it wears the pick's mark: the bright gold border (the second
	   pixel an inset shadow, so the switch never changes size) and a gold knob. */
	.hide-edits-toggle input:checked {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	.hide-edits-toggle input:checked::before {
		transform: translateX(16px);
		background: var(--color-you);
	}
	.hide-edits-toggle input:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.hide-edits-toggle input::before {
			transition: none;
		}
	}
</style>
