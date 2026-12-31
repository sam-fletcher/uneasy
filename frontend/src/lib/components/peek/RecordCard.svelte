<!--
  RecordCard.svelte — the card the "Laws, rumors and tones" link opens (DECISIONS "Screen
  anatomy" > "Laws, rumors and tones while writing", owner, 2026-12-12; boards LR1, LR3).

      LAWS                        each heading sticks while you're in its section
      1 …law… …but addendum
      2 TREATY …terms…
      RUMORS
      1 About ◆ name: …rumor…
      2 TRUTH …a declared truth, or a question — its answer…
      TONES · not locked yet      only before the Main Event
      ■ INCLUDE topic · topic
      ■ NEVER topic

  Truths follow the rumors, each marked TRUTH (owner, 2026-12-13): the card has no "Truths"
  heading as the Rumors tab does, and a truth, which can't be contradicted, must never read as
  hearsay.

  A fixed order, the record's own. No title line (the card is always the same one), no
  bylines, and no source on a rumor, not even "Unknown". Tones list only Include and Never,
  grouped by the tile (the strictest setting at the table), never the viewer's own setting or
  floor, so no one can read who set what. The words are players' words, so they are never
  parsed for names, nothing in here opens another peek, and reading it marks nothing seen.
-->
<script lang="ts">
	import './peekCard.css';
	import type { Asset, Law, Player, Rumor, ToneTopic, Treaty, Truth } from '#lib/api/index.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import { lockedTones } from '#lib/tones/toneGroups.js';

	interface Props {
		/** Only what the card may show: no byline or source can be read from these. */
		laws: Pick<Law, 'id' | 'text' | 'addendum'>[];
		treaties: Pick<Treaty, 'id' | 'terms'>[];
		rumors: Pick<Rumor, 'id' | 'text' | 'target_asset_id'>[];
		truths: Pick<Truth, 'id' | 'question' | 'text'>[];
		toneTopics: ToneTopic[];
		tonesLocked: boolean;
		/** For a rumor's "About" line. */
		assets: Asset[];
		players: Player[];
		/** Cap the card here; it scrolls. */
		maxHeight?: number | null;
	}

	const {
		laws,
		treaties,
		rumors,
		truths,
		toneTopics,
		tonesLocked,
		assets,
		players,
		maxHeight = null,
	}: Props = $props();

	const uid = $props.id();
	const tones = $derived(lockedTones(toneTopics).groups.filter((g) => g.status !== 'avoid_detail'));

	/** The asset a rumor is about and who owns it now, or null when it names none. */
	function aboutOf(rumor: Props['rumors'][number]): { name: string; owner: Player | null } | null {
		const asset = rumor.target_asset_id == null ? undefined : assets.find((a) => a.id === rumor.target_asset_id);
		if (!asset) return null;
		return { name: asset.name, owner: players.find((p) => p.id === asset.owner_id) ?? null };
	}
</script>

<div class="peek-card record-card" style:max-height={maxHeight == null ? undefined : `${maxHeight}px`}>
	<!-- Keyboard-scrollable only when it has something to scroll to. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="body" data-peek-body tabindex={maxHeight == null ? undefined : 0}>
		<section aria-labelledby="{uid}-laws">
			<h3 class="head" id="{uid}-laws">Laws</h3>
			{#if laws.length === 0 && treaties.length === 0}
				<p class="empty">No laws yet.</p>
			{:else}
				<ol class="entries">
					{#each laws as law, i (law.id)}
						<li>
							<span class="number" aria-hidden="true">{i + 1}</span>
							<span class="words">
								{law.text}{#if law.addendum}{' '}<span class="addendum">…{law.addendum}</span>{/if}
							</span>
						</li>
					{/each}
					<!-- Treaties follow the laws, as on the record's Laws tab, and the numbering runs on. -->
					{#each treaties as treaty, i (treaty.id)}
						<li>
							<span class="number" aria-hidden="true">{laws.length + i + 1}</span>
							<span class="words"><span class="kind">Treaty</span>{' '}{treaty.terms}</span>
						</li>
					{/each}
				</ol>
			{/if}
		</section>

		<section aria-labelledby="{uid}-rumors">
			<h3 class="head" id="{uid}-rumors">Rumors</h3>
			{#if rumors.length === 0 && truths.length === 0}
				<p class="empty">No rumors yet.</p>
			{:else}
				<ol class="entries">
					{#each rumors as rumor, i (rumor.id)}
						{const about = $derived(aboutOf(rumor))}
						<li>
							<span class="number" aria-hidden="true">{i + 1}</span>
							<span class="words">
								{#if about}<span class="about">
										About{' '}{#if about.owner}<span class="about-shape">
												<PlayerShape player={about.owner} label="{about.owner.display_name}’s" />
											</span>{/if}<span class="about-name"><AssetName name={about.name} /></span>:
									</span>{' '}{/if}{rumor.text}
							</span>
						</li>
					{/each}
					<!-- Truths follow the rumors, as on the Rumors tab, and the numbering runs on. -->
					{#each truths as truth, i (truth.id)}
						<li>
							<span class="number" aria-hidden="true">{rumors.length + i + 1}</span>
							<span class="words">
								<span class="kind">Truth</span>{' '}{#if truth.question}<span class="question">
										{truth.question}
									</span>{' — '}{/if}{truth.text}
							</span>
						</li>
					{/each}
				</ol>
			{/if}
		</section>

		<section aria-labelledby="{uid}-tones">
			<h3 class="head" id="{uid}-tones">
				Tones{#if !tonesLocked}{' '}<span class="unlocked">· not locked yet</span>{/if}
			</h3>
			<div class="tones">
				{#each tones as group (group.status)}
					<p class="tone-line" data-status={group.status}>
						<span class="swatch" aria-hidden="true"></span><span class="tone-label">
							{group.label}
						</span>{' '}{group.topics.map((t) => t.topic).join(' · ')}
					</p>
				{:else}
					<p class="empty">No tones set yet.</p>
				{/each}
			</div>
		</section>
	</div>
</div>

<style>
	.body {
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0 var(--space-3) var(--space-3);
	}
	/* Focused to be scrolled with the keys. The ring is drawn inside: the card clips. */
	.body:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}

	/* The label voice in deep gold, on the card's own fill so entries pass under it. */
	.head {
		position: sticky;
		top: 0;
		z-index: 1;
		margin: 0 calc(-1 * var(--space-3));
		padding: var(--space-3) var(--space-3) var(--space-2);
		background: var(--color-surface);
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text-gold);
		font-size: var(--text-label);
		font-weight: 400;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.unlocked {
		color: var(--color-text-faint);
		letter-spacing: 0.06em;
	}

	.entries,
	.tones,
	.empty {
		margin: 0;
		padding: var(--space-2) 0 var(--space-1);
	}
	.entries {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		list-style: none;
	}
	.entries li {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}
	.number {
		flex: none;
		min-width: var(--space-3);
		color: var(--color-text-gold);
		font-size: var(--text-label);
	}
	.words {
		min-width: 0;
		white-space: pre-wrap;
	}
	/* The owner's shape sits in the line, 4px ahead of the name (PlayerShape draws a block). */
	.about-shape {
		display: inline-block;
		margin-right: var(--space-1);
	}
	.addendum,
	.about-name,
	.question {
		color: var(--color-text-secondary);
	}
	.about,
	.empty {
		color: var(--color-text-faint);
	}
	.kind,
	.tone-label {
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}
	.kind {
		color: var(--color-text-faint);
	}

	.tones {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.tones .empty {
		padding: 0;
	}
	/* A swatch and its group's name, run in with the topics. */
	.tone-line {
		margin: 0;
	}
	.swatch {
		display: inline-block;
		width: var(--space-3);
		height: var(--space-3);
		margin-right: var(--space-2);
		border-radius: var(--radius-piece);
	}
	.tone-line[data-status='include'] .swatch {
		background: var(--color-tone-include);
	}
	.tone-line[data-status='never'] .swatch {
		background: var(--color-danger-muted);
	}
	.tone-label {
		margin-right: var(--space-1);
		color: var(--color-text-secondary);
	}
</style>
