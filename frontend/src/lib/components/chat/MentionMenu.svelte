<!--
  MentionMenu.svelte — the list over the message box: the people you can ping
  ("@"), and every asset you can name ("#").

  A layer like the persona menu (raised surface, a control's border, no shadow:
  only sheets cast one), opening above the message box. Two tabs, "Ping a peer"
  ("Ping a player" as yourself) and "Name an asset", say what each symbol does
  and switch between them (owner, 2026-12-27, "Naming an asset in chat"); the
  rows scroll below them. Before any asset exists there are no tabs, and the list
  has its heading instead. Every row is at least 44px:
    a ping      the owner's shape, then the name, a peer's in italics in its
                owner's full colour, a player's in theirs. A peer nobody speaks
                for is greyed out and cannot be picked ("unclaimed: nobody speaks
                for them"), because naming them would ping no one (owner,
                2026-12-05).
    an asset    the owner's shape, the type's icon, the name in italics in main
                text; a long name wraps and the row grows. A destroyed one is
                faint, says "destroyed", and can be picked.

  A listbox for a screen reader: the message box owns it (aria-controls /
  aria-activedescendant) and keeps the focus, so the keyboard never leaves it.
  A group's heading labels the group around its rows and is never an option, so
  the arrows run from row to row past it. The tabs sit outside the listbox and
  out of the tab order (Tab picks a row): a keyboard player switches by typing
  the other symbol. ComposerField handles the keys; this draws and reports.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { Player } from '#lib/api/index.js';
	import { mentionOptionID, type MentionLayer, type MentionOption, type MentionTab } from '#lib/chat/chatMentions.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import AtGlyph from '#lib/components/AtGlyph.svelte';
	import HashGlyph from '#lib/components/HashGlyph.svelte';

	interface Props {
		id: string;
		layer: MentionLayer;
		/** What has been typed after the symbol: a new one scrolls the rows to the top. */
		query: string;
		activeIndex: number;
		players: Player[];
		onPick: (option: MentionOption) => void;
		onTab: (tab: MentionTab) => void;
	}

	const { id, layer, query, activeIndex, players, onPick, onTab }: Props = $props();

	/** Where each group's first row falls in the flat list the arrows follow. */
	const starts = $derived(
		layer.groups.map((_, g) => layer.groups.slice(0, g).reduce((n, x) => n + x.options.length, 0)),
	);
	const tabs = $derived<[MentionTab, string][]>(
		layer.tabs
			? [
					['ping', layer.tabs.ping],
					['name', layer.tabs.name],
				]
			: [],
	);

	// The layer opens above the field, and there is not always room: a phone's
	// keyboard leaves little above the message box, and the edit field sits in the
	// feed, which cuts off what stands above its top. The tabs are at the layer's top,
	// so it is held to the room there is, and they stay in reach. Where the feed itself
	// has no room for them (a short window, a phone on its side), the layer leaves the
	// feed and stands over what is above it.
	let menu = $state<HTMLElement | null>(null);
	/** The scroller the field stands in: the feed for the edit field, none for the message box. */
	function feedOf(field: HTMLElement): HTMLElement | null {
		let at = field.parentElement;
		while (at && !/(auto|scroll)/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
		return at;
	}
	/** `reveal` also scrolls the feed to make room; a player's own scrolling only moves the layer. */
	function fit(el: HTMLElement, reveal = true) {
		const field = el.parentElement;
		if (!field) return;
		const feed = feedOf(field);
		const fieldBox = () => field.getBoundingClientRect();
		// Where the screen the player can see begins. iOS Safari, keyboard up, reports an
		// offset below the field being typed in, though its rects already start at the
		// screen's top: such a figure is ignored.
		const screenTop = () => {
			const offset = window.visualViewport?.offsetTop ?? 0;
			return offset < fieldBox().top ? offset : 0;
		};
		const roomBelow = (top: number) => fieldBox().top - Math.max(screenTop(), top) - 8;
		const room = () => roomBelow(feed?.getBoundingClientRect().top ?? 0);
		const tap = parseFloat(getComputedStyle(el).getPropertyValue('--size-tap'));
		if (feed && reveal) {
			// The line being typed stays on screen; then more room for the tabs and two
			// rows, if the field has some to move down into.
			const below = () => fieldBox().bottom - feed.getBoundingClientRect().bottom;
			if (below() > 0) feed.scrollTop += below();
			const short = tap * 3 + 16 - room();
			if (short > 0 && below() < 0) feed.scrollTop -= Math.min(short, -below());
		}
		// Never less than the tabs and one row.
		const least = tap * 2 + 16;
		const lift = feed != null && room() < least && roomBelow(0) > room();
		const box = fieldBox();
		el.style.position = lift ? 'fixed' : '';
		el.style.left = lift ? `${box.left}px` : '';
		el.style.width = lift ? `${box.width}px` : '';
		el.style.bottom = lift ? `calc(${document.documentElement.clientHeight - box.top}px + var(--space-1))` : '';
		el.style.setProperty('--mention-room', `${Math.max(lift ? roomBelow(0) : room(), least)}px`);
	}
	$effect(() => {
		void resetKey;
		const el = menu;
		// After the field has grown to the words just typed.
		if (el) void tick().then(() => fit(el));
	});
	// And again as a keyboard comes up or the page moves under the layer.
	$effect(() => {
		const el = menu;
		if (!el) return;
		const again = () => fit(el);
		const follow = () => fit(el, false);
		const feed = el.parentElement ? feedOf(el.parentElement) : null;
		const targets: [EventTarget | null, string, () => void][] = [
			[window.visualViewport, 'resize', again],
			[window.visualViewport, 'scroll', again],
			[window, 'scroll', again],
			[feed, 'scroll', follow],
		];
		for (const [target, type, on] of targets) target?.addEventListener(type, on);
		return () => {
			for (const [target, type, on] of targets) target?.removeEventListener(type, on);
		};
	});

	// Keep the active row in sight as the arrows move; a new filter or tab starts at
	// the top. Keyed on the words and the tab, not the layer, which is rebuilt
	// whenever a message arrives and must not move a list being scrolled.
	let scroller = $state<HTMLElement | null>(null);
	const resetKey = $derived(`${layer.tab}:${query}`);
	$effect(() => {
		void resetKey;
		const i = activeIndex;
		const box = scroller;
		if (!box) return;
		if (i === 0) {
			box.scrollTop = 0;
			return;
		}
		const row = box.querySelector<HTMLElement>(`#${CSS.escape(mentionOptionID(id, i))}`);
		if (!row) return;
		if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
		else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
			box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
		}
	});
</script>

<!-- A tap anywhere on the layer (a tab, a heading, the padding, a row) keeps the
     message box's focus: a blur would close the list and, on a phone, drop the
     keyboard. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="mention-menu" bind:this={menu} onmousedown={(e) => e.preventDefault()}>
	{#if layer.tabs}
		<div class="mention-tabs" role="tablist" aria-label="What to add">
			{#each tabs as [tab, label] (tab)}
				<button
					type="button"
					role="tab"
					class="mention-tab"
					class:open={layer.tab === tab}
					aria-selected={layer.tab === tab}
					aria-controls={id}
					tabindex="-1"
					onclick={() => onTab(tab)}
				>
					{#if tab === 'ping'}<AtGlyph size={16} />{:else}<HashGlyph size={16} />{/if}
					<span>{label}</span>
				</button>
			{/each}
		</div>
	{:else}
		<p class="mention-heading" id={`${id}-heading`}>{layer.heading}</p>
	{/if}
	<div class="mention-scroll" bind:this={scroller}>
		<div
			class="mention-list"
			role="listbox"
			{id}
			aria-label={layer.tabs ? layer.tabs[layer.tab] : undefined}
			aria-labelledby={layer.tabs ? undefined : `${id}-heading`}
		>
			{#each layer.groups as group, g (group.heading)}
				<div role="group" aria-labelledby={group.heading == null ? undefined : `${id}-group-${g}`}>
					{#if group.heading != null}
						<div class="mention-heading" role="presentation" id={`${id}-group-${g}`}>{group.heading}</div>
					{/if}
					{#each group.options as o, j (`${o.kind}-${o.id}`)}
						{const i = $derived(starts[g] + j)}
						{const owner = $derived(players.find((p) => p.id === o.ownerID) ?? null)}
						<!-- Taps keep the message box's focus (mousedown is swallowed), so the
						     keyboard stays up on a phone and a pick lands at the caret. The keys are
						     the message box's (it owns the listbox with aria-activedescendant), not
						     the row's. -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<div
							id={mentionOptionID(id, i)}
							class="mention-option {o.kind}"
							class:active={i === activeIndex}
							class:disabled={o.disabled}
							class:destroyed={o.destroyed}
							role="option"
							tabindex="-1"
							aria-selected={i === activeIndex}
							aria-disabled={o.disabled ? 'true' : undefined}
							style:--option-color={o.disabled || o.kind === 'named' ? undefined : playerColorByID(o.ownerID, players)}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => {
								if (!o.disabled) onPick(o);
							}}
						>
							{#if owner}<PlayerShape player={owner} label={o.kind === 'named' ? owner.display_name : undefined} />{/if}
							{#if o.assetType}<span class="mention-type"><AssetTypeIcon type={o.assetType} /></span>{/if}
							<span class="mention-text">
								<span class="mention-name">
									{#if o.kind === 'player'}{o.name}{:else}<AssetName name={o.name} />{/if}
								</span>
								{#if o.disabled}<span class="mention-note">unclaimed: nobody speaks for them</span>{/if}
							</span>
							{#if o.destroyed}<span class="mention-destroyed">destroyed</span>{/if}
						</div>
					{/each}
				</div>
			{/each}
		</div>
		{#if layer.empty}
			<p class="mention-empty">{layer.empty}</p>
		{/if}
	</div>
</div>

<style>
	/* A layer over the feed, drawn as the persona menu is: a raised surface with a
	   control's border. It fills the box's width, since a long name and the
	   "unclaimed" note need the room on a phone. The tabs stay put and the rows
	   scroll under them, within one height for the whole layer. */
	.mention-menu {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(100% + var(--space-1));
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		/* Over the persona menu's 60 too: only one is ever open, but a late tap on the
		   persona bar must not leave this behind it. */
		z-index: 61;
		max-height: min(50vh, calc(var(--size-tap) * 5 + var(--space-6)), var(--mention-room, 100vh));
	}
	.mention-scroll {
		position: relative;
		min-height: 0;
		overflow-y: auto;
	}

	/* The two halves: each its glyph and words, 44px. The open one is bright gold
	   with a 2px line under it. */
	.mention-tabs {
		display: flex;
		flex-shrink: 0;
		border-bottom: 1px solid var(--color-border);
	}
	.mention-tab {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		min-height: var(--size-tap);
		padding: 0 var(--space-1);
		border: none;
		border-bottom: 2px solid transparent;
		border-radius: 0;
		background: none;
		font-family: inherit;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.mention-tab.open {
		color: var(--color-you);
		border-bottom-color: var(--color-you);
	}

	.mention-heading {
		margin: 0;
		padding: var(--space-1) var(--space-3);
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-secondary);
		overflow-wrap: anywhere;
	}

	.mention-empty {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-small);
		color: var(--color-text-faint);
	}

	.mention-option {
		display: flex;
		align-items: center;
		/* The shape sits 4px from the name it leads (--space-1). */
		gap: var(--space-1);
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border-radius: var(--radius-control);
		font-size: var(--text-small);
		color: var(--option-color, var(--color-text-faint));
		cursor: pointer;
	}
	.mention-option.named {
		color: var(--color-text);
		padding-block: var(--space-1);
	}
	.mention-type {
		display: flex;
		flex: none;
	}
	.mention-type :global(.type-icon) {
		color: var(--color-text-secondary);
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
	   and not a thing to press. A destroyed asset is as faint but can be picked. */
	.mention-option.disabled,
	.mention-option.destroyed {
		color: var(--color-text-faint);
	}
	.mention-option.disabled {
		cursor: default;
	}
	.mention-option.disabled :global(.player-shape path),
	.mention-option.destroyed :global(.player-shape path) {
		fill: currentColor;
	}
	.mention-option.destroyed :global(.type-icon) {
		color: inherit;
	}

	.mention-text {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
	}
	.mention-name {
		overflow-wrap: anywhere;
	}
	.mention-note,
	.mention-destroyed {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	.mention-destroyed {
		flex: none;
	}
</style>
