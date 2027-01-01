<!--
  StepHeading.svelte — the heading of the open step: the current ask, in two lines.

      Your move · also ◆ alice         the who-line (14px)
      Aid or interfere                 the step alone, deep gold (18px)

  It is the first line of whatever step is open. The heading is the step label,
  capitalised, in the game's colour (deep gold: the game is asking). The line
  above it says who the game waits on: "Your move" in bright gold (the nudge, not
  a heading), or faint "Waiting on" followed by each owed player's shape and name
  in their colour: at most two, then "and others". When you are one of several
  owed it names one other, then "and others" ("Your move · also ◆ alice and
  others"; the cap is lib/table/stepHeading.ts's MAX_NAMED_WITH_YOURS). The clock on a
  player's chip points at the same fact through a mark.

  Each name is wrapped with the comma or "and" that follows it (`.who-item`,
  nowrap), so a wrapped line can never start with a comma or a stray "and".

  One <h2> holds both lines so a screen reader gets one heading: "Waiting on alice
  and bob. The plan’s delay". The wording comes from lib/table/stepHeading.ts, which is
  fed by the same derivation as the clocks, so they can't disagree.

  The who-line is the viewer's own reading of who the game waits on, so it carries `data-own`: inside
  a watcher's copy (app.css, [data-watching]) the step label beside it fades with the copy and the
  who-line does not. Hence the h2 itself is never faded, only the label.

  Below a watcher's copy a viewer's own optional move opens with the same two lines, the who-line
  reading "While you wait" (`whileYouWait`, lib/table/stepHeading.ts): nobody waits on that move, so the
  line must not say "Your move".

  The scene's ending has its own words on that line (`whenSatisfied`): "When you're satisfied" for
  the scene's owner, in bright gold; on a watcher's copy "When ◆ alice is satisfied", faint like
  "Waiting on". That line speaks to the reader too, so on a copy it carries `data-own` and doesn't
  fade, while "End the scene" below it does (owner, 2026-12-22).

  A state that waits on no one but names its step (the end's "Final standings")
  has no who-line: the heading is drawn alone.

  A change made while the player watches turns over like a ledger line (LedgerTurn): only the
  part whose words changed, the who-line, the label or both. A newly mounted heading arrives
  still, as it does inside a panel that a hand-off has just opened (owner, 2026-12-11, "Motion").

  Pass the already-computed heading (or null, and nothing renders), so a caller
  that has to decide where the heading goes can ask once. Extra content (a plan's
  own title, a roll's difficulty) goes in the step's body, not here: the heading
  is only the ask.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { headingName, type DemandedFrom, type StepHeading } from '#lib/table/stepHeading.js';
	import DemandHandMark from '#lib/components/shared/DemandHandMark.svelte';
	import DemandHandButton from '#lib/components/shared/DemandHandButton.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import LedgerTurn from '#lib/components/shared/LedgerTurn.svelte';

	interface Props {
		heading: StepHeading | null;
	}
	const { heading }: Props = $props();

	// What the who-line reads as: it turns over when this changes, not when a name or a
	// colour is redrawn.
	const whoKey = (h: StepHeading) =>
		JSON.stringify([
			h.yours,
			h.more,
			demandedKey(h.yoursDemandedFrom),
			h.who.map((part) => ('player' in part ? [part.player.id, demandedKey(part.demandedFrom)] : part.text)),
		]);
	const demandedKey = (from?: DemandedFrom) => (from == null ? null : from === 'you' ? 'you' : from.id);
</script>

<!-- The red words after a name: the demand's hand, "demanded from" and whom (design principle 10:
     "you" on the preparer's own screen). One nowrap piece, so a line that wraps moves all of it to
     the next line and never splits it. `tail` is the comma or "and" that follows, kept inside the
     piece so it can't start a line. -->
{#snippet demandedWords(line: StepHeading, from: DemandedFrom, tail?: Snippet)}<span class="who-demanded">
		{#if line.demand}<DemandHandButton
				planID={line.demand.planID}
				demander={line.demand.demander.display_name}
				variant="inline"
			/>{:else}<DemandHandMark size={14} />{/if}{' '}<span class="demanded-words">
			demanded from
		</span>{' '}{#if from === 'you'}<span class="demanded-words"> you </span>{:else}<PlayerName
				player={from}
			/>{/if}{#if tail}{@render tail()}{/if}
	</span>{/snippet}

{#snippet whoWords(line: StepHeading)}{const last = $derived(line.who.length - 1)}{#if line.yours}<span class="who-you">
			Your move
		</span>{#if line.yoursDemandedFrom}{' '}{@render demandedWords(
				line,
				line.yoursDemandedFrom,
			)}{/if}{#if line.who.length > 0}{' '}<span class="who-faint" aria-hidden="true"> · </span>{' '}<span
				class="who-faint"
			>
				also
			</span>{/if}{:else}<span class="who-faint">
			Waiting on
		</span>{/if}{#each line.who as part, i (i)}{' '}{#snippet connector()}{#if i < last}{#if i + 1 === last && !line.more}{' '}<span
						class="who-faint"
					>
						and
					</span>{:else}<span class="who-faint">,</span>{/if}{:else if line.more}{' '}<span class="who-faint">
					and others
				</span>{/if}{/snippet}{#if 'player' in part && part.demandedFrom}<span class="who-name">
				<PlayerName player={part.player} label />
			</span>{' '}{@render demandedWords(line, part.demandedFrom, connector)}{:else}<span class="who-item">
				{#if 'player' in part}<PlayerName player={part.player} label />{:else}<span class="who-faint">
						{part.text}
					</span>{/if}{@render connector()}
			</span>{/if}{/each}{/snippet}

{#snippet labelWords({ label, labelAsset }: StepHeading)}{#if labelAsset && label.endsWith(labelAsset)}{label.slice(
			0,
			-labelAsset.length,
		)}<AssetName name={labelAsset} />{:else}{label}{/if}{/snippet}

{#if heading}
	<!-- With a hand button inside it, the heading's name is given as its words alone, or a screen reader
	     reads the button's name in the middle of the sentence. -->
	<h2 class="step-heading" data-yours={heading.yours} aria-label={heading.demand ? headingName(heading) : undefined}>
		<!-- The spaces are written as {' '} because Svelte trims a space at the edge of an
		     element, and "alice, bob and others" has to keep every one of them. Each name
		     is one nowrap span with the comma (or "and") that follows it: the comma can't
		     start a wrapped line. The who-line and the label each turn over on their own when
		     their words change while the player watches (LedgerTurn); "While you wait" never
		     changes. -->
		{#if heading.whenSatisfied === 'you'}<span class="who-line">
				<span class="who-you">When you’re satisfied</span>
			</span>{:else if heading.whenSatisfied}<span class="who-line" data-own>
				<span class="who-faint"> When </span>{' '}{#if heading.whenSatisfied === 'someone'}<span class="who-faint">
						someone
					</span>{:else}<PlayerName player={heading.whenSatisfied} label />{/if}{' '}<span class="who-faint">
					is satisfied
				</span>
			</span>{:else if heading.whileYouWait}<span class="who-line" data-own>
				<span class="who-you">While you wait</span>
			</span>{:else if !heading.alone}<span class="who-line" data-own>
				<LedgerTurn value={heading} words={whoKey(heading)} children={whoWords} />
			</span>{/if}{#if heading.label}{#if !heading.alone || heading.whileYouWait}<span class="sr-only">
					{'. '}
				</span>{/if}<span class="step-label">
				<LedgerTurn value={heading} words={heading.label} children={labelWords} />
			</span>{/if}
	</h2>
{/if}

<style>
	.step-heading {
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: var(--text-heading);
		font-weight: inherit;
		line-height: 1.3;
		color: var(--color-text-gold);
	}
	/* The line above: 14px, the secondary size. "Your move" is the nudge, in the
	   bright gold that means you; the rest is faint, and each name is in its
	   player's colour (PlayerName). */
	.who-line {
		font-size: var(--text-small);
		line-height: 1.4;
	}
	.who-you {
		color: var(--color-you);
	}
	.who-faint {
		color: var(--color-text-faint);
	}
	/* A name that carries the demand's words: the name is its own nowrap piece and the red words
	   after it are another, so a line that doesn't fit moves "☞ demanded from ravi" down whole
	   and leaves the name where it was. */
	.who-name {
		white-space: nowrap;
	}
	.who-demanded {
		white-space: nowrap;
		color: var(--color-danger);
	}
	.demanded-words {
		color: var(--color-danger);
	}
	.who-demanded :global(.demand-hand) {
		vertical-align: -2px;
	}
	/* A name and the comma or "and" after it stay on one line; the break falls between
	   names, never before a comma. */
	.who-item {
		white-space: nowrap;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
