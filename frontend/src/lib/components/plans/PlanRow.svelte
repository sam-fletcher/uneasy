<!-- PlanRow.svelte
  One plan on the preparation step: a disclosure row (the tapRow.css recipe,
  like ChecklistRow, but with the open state held by the caller, because only one
  row may be open at a time and opening another shuts it). Owner's ruling,
  "Preparing a plan", 2026-11-29, canvas page r10.

  THE HEAD, left to right: the rank mark (an empty slot of the same width when
  there is none, so the names stay in line), the plan's name with its subtitle,
  the word beside the chevron, and the chevron. The subtitle exists only once the
  plan has been prepared ("Prepared by" and the preparers). The word is the
  delay ("4 ROWS"), the orange "⚠ FINALE" warning, or, on a faint row the player
  can't pick, the reason word. A faint row is still pressable: it opens on one
  plain sentence.

  OPENING IS THE PICK. No tick, no frame: the open row, its form and its main
  button already say which plan.

  The body is the caller's markup, so what it styles is the caller's.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/statusText.css';
	import type { Snippet } from 'svelte';
	import InControl from '#lib/components/shared/InControl.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Player } from '#lib/api/index.js';

	interface Props {
		title: string;
		/** The players who have prepared this plan, in placement order. Empty: no
		 *  second line ("Prepared by" is the only subtitle a row ever has). */
		preparedBy?: Player[];
		/** The rank mark, or nothing. */
		mark?: Snippet;
		/** Show the mark's slot (so names line up) even when there is no mark. */
		markSlot?: boolean;
		word: string;
		/** The word is the orange finale warning: it takes the warning mark. */
		warn?: boolean;
		/** Can't be picked: faint title and word. */
		faint?: boolean;
		open: boolean;
		/** A watcher's copy of the focus player's open row can't be shut by the watcher. */
		pinned?: boolean;
		/** The row head was pressed; it is handed over so the caller can hold it in place. */
		onToggle: (head: HTMLElement) => void;
		onHover?: () => void;
		onLeave?: () => void;
		/** Unique on the page: the aria-controls target. */
		id: string;
		children?: Snippet;
	}

	const {
		title,
		preparedBy = [],
		mark,
		markSlot = true,
		word,
		warn = false,
		faint = false,
		open,
		pinned = false,
		onToggle,
		onHover,
		onLeave,
		id,
		children,
	}: Props = $props();
</script>

<section class={['plan-row disclosure', { open, 'has-body': open, faint }]}>
	<button
		type="button"
		class="tap-row row-head"
		aria-expanded={open}
		aria-controls={open ? id : undefined}
		aria-disabled={pinned || undefined}
		onclick={(e) => {
			if (!pinned) onToggle(e.currentTarget);
		}}
		onmouseenter={onHover}
		onmouseleave={onLeave}
		onfocus={onHover}
		onblur={onLeave}
	>
		{#if markSlot}<span class="row-rank"><InControl>{@render mark?.()}</InControl></span>{/if}
		<span class="row-text">
			<span class="row-title">{title}</span>
			{#if preparedBy.length > 0}
				<span class="row-subtitle">
					Prepared by{#each preparedBy as p, i (p.id)}{i > 0 ? ', ' : ' '}<PlayerName
							player={p}
							label
							size={12}
						/>{/each}
				</span>
			{/if}
		</span>
		<span class={['row-word status-word', { warning: warn }]}>
			{#if warn}<ToneMark tone="warning" size={14} />{/if}{word}
		</span>
		<RowMark kind="caret" {open} />
	</button>
	{#if open}
		<div class="row-body disclosure-body" {id}>
			{@render children?.()}
		</div>
	{/if}
</section>

<style>
	.plan-row {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.row-rank {
		display: inline-flex;
		flex: none;
		width: 20px;
	}
	.row-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.row-title {
		color: var(--color-text);
		font-size: var(--text-body);
		min-width: 0;
	}
	.row-subtitle {
		color: var(--color-text-faint);
		font-size: var(--text-small);
		line-height: 1.35;
	}
	.row-word {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}

	/* A plan the player can't pick: faint words, never a faded row, because a
	   fade takes the text under the contrast floor. */
	.plan-row.faint .row-title,
	.plan-row.faint .row-word {
		color: var(--color-text-faint);
	}

	/* One column, a gap of 12px between the fiction line, the form and the button;
	   the plan's own form owns the rhythm inside itself. */
	.row-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.row-body > :global(p) {
		margin: 0;
	}
</style>
