<!--
  plans/shared/FinishedStep.svelte — a step that is over, as one line.

      ⚑ otto prepared Seek Answers
      ✎ “the harbour ledgers”                ⌄

  The play area reads as a plan's steps in order: finished steps collapse to a
  line like this one, and only the open step is expanded (and carries the
  heading, see shared/StepHeading). The line is small secondary text with the
  step's mark in front, and a thin rule between it and the next, so a run of
  them reads as a list.

  A finished step is ALWAYS ONE LINE (owner ruling, 2026-11-30). A plan like the
  duel piles up five or more of them, and a line each keeps them a list to scan:
  so none wraps while it is shut, the preparation line included (the old `wrap`
  prop is gone).

    - A line that does not fit is cut with an ellipsis, and the line opens on
      tap to the whole text. It opens IN PLACE: the same row stops cutting and
      wraps to show all of it, so the words are drawn once (a second copy beneath
      would show the first half twice, and a screen reader would read it twice).
    - A line that fits and has nothing more to say is plain text and presses
      nothing.
    - A line whose words hold a line break (`breaks`) counts as cut however
      short it is: the one line runs the breaks together, and a player's words
      keep them wherever their whole text is shown (owner, 2026-12-03).
    - A line with a `detail` is a disclosure (tapRow.css): a tappable row with
      a chevron that points down and flips up. The detail opens beneath the row,
      after the whole text if the line was cut.

  Whether a line is cut is measured where it renders (lineFit.ts: the text's
  scrollWidth against its clientWidth, as one line), re-checked on resize, on a
  change of the words and when the fonts arrive, so the same line can be a
  button on a phone and plain on a wide screen. A line with no detail has its chevron
  only because it is cut, and the chevron takes room from the text; that room is
  counted back in the measure, so a line's answer never depends on whether it came
  from a narrower window (see isCut's `spare`). Server-side, and before the first
  measure, it is assumed to fit. A cut line is a real <button> (aria-expanded),
  so keyboard and screen-reader users get it too, and its name is the whole text.
  If the window grows until an open line fits, it closes and becomes plain; focus
  it held moves to the line's own step, never to <body>.

  `mark` is a house mark of the step's noun (the plan's flag, the roll's die,
  the pencil for words someone wrote, a delayed newcomer's peer icon); the caller
  passes it so the mark is drawn once, in LogMark or AssetTypeIcon, and never here.

  A line never needs a `detail` just to carry its own text: a long note is
  one `children` and opens to itself. Give a `detail` only for MORE than the
  line says (the dice of a roll, the sentence a tie adds).
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import { untrack, type Snippet } from 'svelte';
	import InControl from '#lib/components/shared/InControl.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import { isCut } from './lineFit';

	interface Props {
		mark: Snippet;
		/** The one line. */
		children: Snippet;
		/** What opens beneath the line, beyond its own text. */
		detail?: Snippet;
		/** Start open (rare: a result worth showing in full the moment it lands). */
		open?: boolean;
		/** The line's words hold a line break, which one line can't show: it opens as a cut line does. */
		breaks?: boolean;
	}

	// `open` seeds the row's own (uncontrolled) state once.
	let { mark, children, detail, open: startOpen = false, breaks = false }: Props = $props();
	// svelte-ignore state_referenced_locally
	let open = $state(startOpen);
	// A page holds many finished lines; the id is what aria-controls names.
	const uid = $props.id();

	// The line's text element, and whether it is wider than the room it has.
	// A line is assumed to fit until measured, which is also what the server renders.
	let textEl = $state<HTMLElement | null>(null);
	let stepEl = $state<HTMLElement | null>(null);
	let buttonEl = $state<HTMLElement | null>(null);
	let measuredCut = $state(false);
	// Cut: the one line shows less than the words as written, by width or by losing a break.
	const cut = $derived(breaks || measuredCut);

	// Pressable when there is more to show: a detail, or text the line cut short.
	const pressable = $derived(!!detail || cut);

	$effect(() => {
		const el = textEl;
		if (!el) return;
		// A line with no detail has a chevron only because it is cut, and the chevron
		// takes room from the text: count that room back, or a line that fits plain
		// (wider than the shrunk box, narrower than the plain one) would stay a button
		// once it had become one. A detail line always has its chevron, so it gets
		// no credit for it.
		const hasDetail = untrack(() => !!detail);
		const measure = () => {
			const row = el.parentElement;
			const caret = hasDetail ? null : row?.querySelector<HTMLElement>('.row-mark');
			const gap = row ? parseFloat(getComputedStyle(row).columnGap) || 0 : 0;
			measuredCut = isCut(el, caret ? caret.offsetWidth + gap : 0);
		};
		measure();
		// The line's box changes on resize or rotation (and when it opens and wraps);
		// its words change when a name or a note does; a web font arriving changes
		// the width of both.
		const size = new ResizeObserver(measure);
		size.observe(el);
		const words = new MutationObserver(measure);
		words.observe(el, { childList: true, characterData: true, subtree: true });
		void document.fonts?.ready.then(measure);
		return () => {
			size.disconnect();
			words.disconnect();
		};
	});

	// A line that stops being pressable (the window grew until it fits) shuts. The
	// button goes with it, so if it held focus, focus moves to the line's own step
	// rather than dropping to <body>: the pre effect sees the button just before it
	// leaves, the next one puts the focus back.
	let refocus = false;
	$effect.pre(() => {
		if (pressable) return;
		if (buttonEl && document.activeElement === buttonEl) refocus = true;
		open = false;
	});
	$effect(() => {
		if (!pressable && refocus) {
			refocus = false;
			stepEl?.focus();
		}
	});
</script>

<div class="done-step" class:disclosure={pressable} class:has-body={!!detail && open} tabindex="-1" bind:this={stepEl}>
	{#if pressable}
		<button
			type="button"
			class="tap-row done-line"
			class:expanded={open && cut}
			aria-expanded={open}
			aria-controls={open && detail ? `done-detail-${uid}` : undefined}
			onclick={() => (open = !open)}
			bind:this={buttonEl}
		>
			<span class="done-mark"><InControl>{@render mark()}</InControl></span>
			<span class="done-text" bind:this={textEl}><InControl>{@render children()}</InControl></span>
			<RowMark kind="caret" {open} />
		</button>
		{#if open && detail}
			<div class="done-detail disclosure-body" id={`done-detail-${uid}`}>{@render detail()}</div>
		{/if}
	{:else}
		<div class="done-line">
			<span class="done-mark">{@render mark()}</span>
			<span class="done-text" bind:this={textEl}>{@render children()}</span>
		</div>
	{/if}
</div>

<style>
	.done-line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2rem;
		padding: var(--space-1) 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-small);
		line-height: 1.3;
		color: var(--color-text-secondary);
	}
	/* The pressable line is the shared tappable row; it keeps its 44px floor. */
	.done-line.tap-row {
		min-height: var(--size-tap);
	}

	/* The mark is faint: it names the kind of step, it isn't the content. */
	.done-mark {
		display: inline-flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-text-faint);
	}
	/* An asset's type icon paints itself --color-text; here it takes the mark's faint ink. */
	.done-mark :global(.type-icon) {
		color: inherit;
	}
	.done-mark :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.done-text {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* A cut line that is open shows all of its words in the same row: it stops
	   cutting and wraps. The row's contents hang from the top at the height a shut
	   row centres them, so the first line does not move when it opens. */
	.done-line.expanded {
		align-items: flex-start;
		/* The room a first line is centred in, and what centres in it. */
		--first-line: calc(var(--size-tap) - 2 * var(--space-2));
		--line-box: 1.3em;
		--mark-size: 16px;
		--caret-size: 20px;
	}
	.done-line.expanded .done-text {
		white-space: normal;
		overflow: visible;
		text-overflow: clip;
		overflow-wrap: anywhere;
		margin-block: calc((var(--first-line) - var(--line-box)) / 2);
	}
	.done-line.expanded .done-mark {
		margin-top: calc((var(--first-line) - var(--mark-size)) / 2);
	}
	.done-line.expanded :global(.row-mark) {
		margin-top: calc((var(--first-line) - var(--caret-size)) / 2);
	}

	/* Focus lands here only when an open line closes under the window growing. */
	.done-step:focus {
		outline: none;
	}
	.done-step:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}

	/* The detail, opened beneath: indented to sit under the text, not under the mark
	   (16px mark + one gap = 24px). */
	.done-detail {
		padding: var(--space-2) 0 var(--space-3) var(--space-5);
		font-size: var(--text-small);
		line-height: 1.4;
		color: var(--color-text-secondary);
	}
</style>
