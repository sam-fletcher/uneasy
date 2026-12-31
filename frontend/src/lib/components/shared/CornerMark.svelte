<!--
  CornerMark.svelte — the notification mark on a door's top-right corner.

  Two marks, after the two patterns players already know (docs/style/components/player-row.md "Marks"):

      tone="act"   the red badge, like an app icon's: something behind this door
                   needs YOU to act, and it stays until you do. Your move, on Play;
                   an at-risk asset, on your own chip.
      tone="new"   the blue dot, like Mail's: something behind this door is new
                   since you looked, and it clears when you look. <NewDot corner>
                   draws this one.

  Only the colour differs: both are a 10px dot ringed in the page colour, laid on
  the corner of whatever they sit in, so the chip, the tabs and the sub-tabs share
  one placement and the two marks can't drift apart. The two never fall on the same
  door. It takes no space: the door's width is the same with or without it.

  The parent must be `position: relative` and should be the door's LABEL (the word,
  or the chip), not a wider box around it, so the corner is the label's corner.

  (Not `cornerBadge.css`, whose `.corner-badge` is the count on an asset card's
  secrets glyph: a different thing, and a global class, so this one's name differs.)

  Pass `label` when nothing beside it says the same in words (a tab); leave it off
  when the door's own label does (a chip's aria-label), and it is hidden from a
  screen reader.

  `small` is the 8px dot a MARK wears rather than a door (a shut asset card's type
  glyph, open eye or note count, when that is what changed: the owner's ruling of
  2026-12-05, "The blue dot on changed assets"). A mark is smaller than a label,
  so its dot is too. Its ring is the colour of whatever it stands on: the parent
  sets `--corner-ring` (a card's surface), defaulting to the page colour.
-->
<script lang="ts">
	interface Props {
		tone: 'act' | 'new';
		/** What a screen reader says. Omit when words on the door already say it. */
		label?: string;
		/** The 8px dot on a mark rather than a door (see above). */
		small?: boolean;
	}

	const { tone, label, small = false }: Props = $props();
</script>

<span
	class={['corner-mark', { small }]}
	data-tone={tone}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
></span>

<style>
	/* The offsets put the dot's centre on the corner, a little out and up, so it
	   reads as pinned to the label rather than part of it. A pill's box corner is
	   empty air, so a pill sets --corner-top / --corner-right to sit the dot on its
	   curve instead (PlayerRow does). */
	.corner-mark {
		position: absolute;
		top: var(--corner-top, -5px);
		right: var(--corner-right, -7px);
		width: 10px;
		height: 10px;
		border-radius: var(--radius-dot);
		box-shadow: 0 0 0 2px var(--corner-ring, var(--color-bg));
		pointer-events: none;
	}
	/* On a mark: 8px, its centre a little out from the mark's corner. */
	.corner-mark.small {
		top: var(--corner-top, -3px);
		right: var(--corner-right, -5px);
		width: 8px;
		height: 8px;
	}
	.corner-mark[data-tone='act'] {
		background: var(--color-danger);
	}
	.corner-mark[data-tone='new'] {
		background: var(--color-highlight);
	}
</style>
