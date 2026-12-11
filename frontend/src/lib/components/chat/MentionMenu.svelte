<!--
  MentionMenu.svelte — the @ list: the people you can ping, over the feed.

  A layer like the persona menu (raised surface, a control's border, no shadow:
  only sheets cast one), opening above the message box. Its heading says whose
  list it is ("Peers in this scene" while you speak as a peer, "Players at this
  table" as yourself). Each row is 44px: the owner's shape, then the name, a
  peer's in italics in its owner's full colour, a player's in theirs. A peer
  nobody speaks for is listed greyed out and cannot be picked ("unclaimed: nobody
  speaks for them"), because naming them would ping no one (owner, 2026-12-05).

  A listbox for a screen reader: the message box owns it (aria-controls /
  aria-activedescendant) and keeps the focus, so the keyboard never leaves it.
  ChatPanel handles the keys and the filter; this only draws and reports a pick.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import { mentionOptionID, type MentionOption } from '#lib/chatMentions.js';
	import { playerColorByID } from '#lib/playerColor.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';

	interface Props {
		id: string;
		heading: string;
		options: MentionOption[];
		activeIndex: number;
		players: Player[];
		onPick: (option: MentionOption) => void;
	}

	const { id, heading, options, activeIndex, players, onPick }: Props = $props();
</script>

<!-- A tap anywhere on the layer (the heading, the padding, a row) keeps the message
     box's focus: a blur would close the list and, on a phone, drop the keyboard. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="mention-menu" onmousedown={(e) => e.preventDefault()}>
	<p class="mention-heading" id={`${id}-heading`}>{heading}</p>
	<ul class="mention-list" role="listbox" {id} aria-labelledby={`${id}-heading`}>
		{#each options as o, i (`${o.kind}-${o.id}`)}
			{@const owner = players.find((p) => p.id === o.ownerID) ?? null}
			<!-- Taps keep the message box's focus (mousedown is swallowed), so the keyboard
			     stays up on a phone and a pick lands at the caret. The keys are the message
			     box's (it owns the listbox with aria-activedescendant), not the row's. -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<li
				id={mentionOptionID(id, i)}
				class="mention-option"
				class:active={i === activeIndex}
				class:disabled={o.disabled}
				role="option"
				aria-selected={i === activeIndex}
				aria-disabled={o.disabled ? 'true' : undefined}
				style:--option-color={o.disabled ? undefined : playerColorByID(o.ownerID, players)}
				onmousedown={(e) => e.preventDefault()}
				onclick={() => {
					if (!o.disabled) onPick(o);
				}}
			>
				{#if owner}<PlayerShape player={owner} />{/if}
				<span class="mention-text">
					<span class="mention-name">
						{#if o.kind === 'peer'}<AssetName name={o.name} />{:else}{o.name}{/if}
					</span>
					{#if o.disabled}<span class="mention-note">unclaimed: nobody speaks for them</span>{/if}
				</span>
			</li>
		{/each}
	</ul>
	{#if options.length === 0}
		<p class="mention-empty">Nobody here to name</p>
	{/if}
</div>

<style>
	/* A layer over the feed, drawn as the persona menu is: a raised surface with a
	   control's border. It fills the box's width, since a long peer's name and the
	   "unclaimed" note need the room on a phone. */
	.mention-menu {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(100% + var(--space-1));
		padding: var(--space-1);
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		/* Over the persona menu's 60 too: only one is ever open, but a late tap on the
		   persona bar must not leave this behind it. */
		z-index: 61;
		max-height: min(50vh, calc(var(--size-tap) * 5 + var(--space-6)));
		overflow-y: auto;
	}

	.mention-heading {
		margin: 0;
		padding: var(--space-1) var(--space-3);
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-secondary);
	}

	.mention-empty {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-small);
		color: var(--color-text-faint);
	}

	.mention-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.mention-option {
		display: flex;
		align-items: center;
		/* The shape sits 4px from the name it leads (--space-1). Its only other child is the name. */
		gap: var(--space-1);
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border-radius: var(--radius-control);
		font-size: var(--text-small);
		color: var(--option-color, var(--color-text-faint));
		cursor: pointer;
	}
	.mention-option.active {
		background: var(--color-surface-2);
	}
	@media (hover: hover) {
		.mention-option:not(.disabled):hover {
			background: var(--color-surface-2);
		}
	}
	/* Greyed out: faint throughout, name and shape (an unavailable control's rule),
	   and not a thing to press. */
	.mention-option.disabled {
		cursor: default;
		color: var(--color-text-faint);
	}
	.mention-option.disabled :global(.player-shape path) {
		fill: currentColor;
	}

	.mention-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.mention-name {
		overflow-wrap: anywhere;
	}
	.mention-note {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
</style>
