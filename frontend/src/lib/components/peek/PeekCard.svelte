<!--
  PeekCard.svelte — the small read-only card an asset's name opens (DECISIONS "Screen
  anatomy" > "Asset peeks", owner, 2026-12-11; boards AP3 and AP4).

      ◆ ♟        Ser Aldric Vane        ★ ⚄ ⊘1     the retinue card's title line
      ─────────────────────────────────────────
      1 Swore an oath… 2 Fears deep water. 3 …      notes run on as numbered senses
      👁 Took the old king's seal ring.              one line per secret you can read

  It is its own card, not the retinue's: read-only for everyone (their own assets too), with
  no open eye, no note count, no caret, no "?" and no new dots, and it marks nothing seen.
  The notes and secrets are players' words, so they are never parsed for names, and nothing
  in here opens another peek. The name is the one flourish: IM Fell English, centred between
  the marks. When the card is capped to the screen (`maxHeight`) the title line stays and the
  rest scrolls, so you always see whose asset it is.
-->
<script lang="ts">
	import '#lib/components/shared/statusText.css';
	import type { Asset, Player, Secret } from '#lib/api/index.js';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import EyeMark from '#lib/components/shared/EyeMark.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import StarMark from '#lib/components/shared/StarMark.svelte';

	interface Props {
		asset: Asset;
		owner?: Player | null;
		/** The secrets on this asset the viewer can read. */
		secrets?: Secret[];
		/** How many more exist that the viewer can't: the title line's struck eye. */
		hidden?: number;
		/** Cap the card here; the body scrolls. */
		maxHeight?: number | null;
	}

	const { asset, owner = null, secrets = [], hidden = 0, maxHeight = null }: Props = $props();

	const dead = $derived(asset.is_destroyed);
</script>

<div class="peek-card" class:destroyed={dead} style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<div class="title" data-peek-title>
		<span class="lead">
			{#if owner}
				<span class="lead-mark"><PlayerShape player={owner} label={owner.display_name} /></span>
			{/if}
			<span class="lead-mark type-glyph"><AssetTypeIcon type={asset.asset_type} /></span>
		</span>
		<span class="name">{asset.name}</span>
		<span class="marks">
			{#if asset.is_main_character}
				<span class="star"><StarMark size={14} label="Main character" /></span>
			{/if}
			{#if asset.is_leveraged && !dead}
				<span class="die" role="img" aria-label="Leveraged"><DieMark size={16} /></span>
			{/if}
			{#if hidden > 0}
				<span class="hidden-secrets" role="img" aria-label={`${hidden} secrets hidden from you`}>
					<EyeMark struck /><span class="count">{hidden}</span>
				</span>
			{/if}
		</span>
		{#if dead}
			<span class="sub status-word danger">Destroyed</span>
		{/if}
	</div>

	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		{#if asset.marginalia.length > 0}
			<p class="senses">
				{#each asset.marginalia as m, i (m.id)}<span class="number">{i + 1}</span><span
						class="note"
						class:torn={m.is_torn}
					>
						{#if m.is_torn}<span class="said">torn: </span>{/if}{m.text}
					</span>{' '}{/each}
			</p>
		{/if}
		{#if secrets.length > 0}
			<ul class="secrets">
				{#each secrets as s (s.id)}
					<li>
						<span class="eye" role="img" aria-label="Secret you can read"><EyeMark size={14} /></span>
						<span class="secret">{s.text}</span>
					</li>
				{/each}
			</ul>
		{/if}
		{#if asset.marginalia.length === 0 && secrets.length === 0}
			<p class="empty-note">No marginalia recorded.</p>
		{/if}
	</div>
</div>

<style>
	/* A card is a game piece. It casts the sheet's shadow (the style guide's "only sheets
	   cast shadows" names this too): it floats over the text it is about. The type is reset
	   in full, since a peek can be drawn inside any surface. */
	.peek-card {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--color-surface);
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
		color: var(--color-text);
		font-size: var(--text-small);
		font-style: normal;
		font-weight: 400;
		line-height: 1.45;
		letter-spacing: normal;
		text-align: left;
		text-transform: none;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	/* The retinue card's own title line: the owner's shape and the type glyph, the name
	   centred in the room between, then the marks. */
	.title {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		column-gap: var(--space-2);
		flex-shrink: 0;
		min-height: var(--size-tap);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}
	.lead,
	.marks {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.lead-mark {
		display: inline-flex;
		align-items: center;
	}
	.type-glyph {
		color: var(--color-text-secondary);
	}
	.name {
		min-width: 0;
		text-align: center;
		font-family: var(--font-display);
		font-size: var(--text-title);
		line-height: 1.15;
	}
	.marks {
		justify-content: flex-end;
		color: var(--color-text-secondary);
	}
	.star {
		display: inline-flex;
		color: var(--color-accent);
	}
	.die {
		display: inline-flex;
		color: var(--color-leveraged);
	}
	.hidden-secrets {
		display: inline-flex;
		align-items: center;
	}
	.count {
		font-size: var(--text-label);
		font-weight: 600;
	}
	.sub {
		grid-column: 1 / -1;
		justify-self: start;
	}
	.destroyed .name {
		color: var(--color-text-faint);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-2) var(--space-3) var(--space-3);
	}
	/* Focused to be scrolled with the keys. The ring is drawn inside: the card clips. */
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	.senses,
	.empty-note {
		margin: 0;
	}
	.number {
		margin-right: var(--space-1);
		color: var(--color-text-gold);
		font-size: var(--text-label);
	}
	.destroyed .note,
	.note.torn {
		color: var(--color-text-faint);
	}
	.note.torn {
		text-decoration: line-through;
		text-decoration-color: var(--color-danger-muted);
	}
	.secrets {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--color-text-secondary);
	}
	.secrets li {
		display: flex;
		gap: var(--space-2);
	}
	/* The eye sits on the first line of its secret. */
	.eye {
		display: inline-flex;
		align-items: center;
		flex: none;
		height: 1.45em;
	}
	.empty-note {
		color: var(--color-text-faint);
	}
	/* Said to a screen reader, not shown: the strike carries it on the screen. */
	.said {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
