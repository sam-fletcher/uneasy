<!-- AssetCreationForm.svelte
  Shared "name + one marginalia" authoring form for every player-created
  asset. A blank asset (no marginalia) is unbreakable and indestructible, so
  every creation route requires exactly one marginalia alongside the name —
  see adr/ASSET_CREATION_MARGINALIA_PLAN.md.

  Renders a live preview card on top (type, name, the one marginalia slot)
  followed by two SuggestionPicker sections. No internal submit button and no
  forced fill order — the caller owns the CTA and gates it on
  `name.trim() && marginalia.trim()`.

  The preview is a game piece, like the card it stands for: the warm border,
  the piece corner and the raised surface, with the marginalia tile inside it.
  The name is just text on it: a line you can't press gets no box.
-->
<script lang="ts">
	import './shared/marginaliaTile.css';
	import type { AssetType } from '$lib/api';
	import { getAssetSuggestions } from '$lib/api';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import AssetTypeIcon from './AssetTypeIcon.svelte';
	import SuggestionPicker from './SuggestionPicker.svelte';

	interface Props {
		gameID: number | string;
		assetType: AssetType;
		name: string;
		marginalia: string;
		disabled?: boolean;
		nameLabel?: string;
		marginaliaLabel?: string;
		/** Field placeholders. Worth overriding where the marginalia slot has a
		 *  specific job — the Prologue's extra peer writes a claimed title into
		 *  it, not a free note — so the generic prompt would misdescribe it. */
		namePlaceholder?: string;
		marginaliaPlaceholder?: string;
	}

	let {
		gameID,
		assetType,
		name = $bindable(''),
		marginalia = $bindable(''),
		disabled = false,
		nameLabel = '1 · Name',
		marginaliaLabel = '2 · First marginalia',
		namePlaceholder = 'Name your new asset…',
		marginaliaPlaceholder = 'A description, a function, a fun fact, or something more poetic…',
	}: Props = $props();

	const typeLabels: Record<AssetType, string> = {
		peer: 'Peer',
		holding: 'Holding',
		artifact: 'Artifact',
		resource: 'Resource',
	};

	let nameSuggestions = $state<string[]>([]);
	let nameSuggLoading = $state(true);
	let nameRerolling = $state(false);
	let marginaliaSuggestions = $state<string[]>([]);
	let marginaliaSuggLoading = $state(true);
	let marginaliaRerolling = $state(false);

	// One fetch hands back the whole unused pool, and the picker walks it
	// locally — so these run once on mount and again only when a player has
	// rerolled through the entire thing. A reroll sets the `rerolling` flag
	// rather than `loading`, which would swap the example for a loading note
	// and jump the panel under the player's thumb.
	//
	// A failed fetch leaves the previous pool in place. Clearing it would
	// collapse the example row (it renders under `loading || length > 0`),
	// so one dropped request on a phone would delete the reroll button for
	// the rest of the form with no way to bring it back.
	async function loadNames() {
		try {
			nameSuggestions = (await getAssetSuggestions(gameID, assetType, 'name')).suggestions;
		} catch {
			// Keep whatever we already had.
		} finally {
			nameSuggLoading = false;
		}
	}

	async function loadMarginalia() {
		try {
			marginaliaSuggestions = (await getAssetSuggestions(gameID, assetType, 'marginalia')).suggestions;
		} catch {
			// Keep whatever we already had.
		} finally {
			marginaliaSuggLoading = false;
		}
	}

	async function rerollNames() {
		nameRerolling = true;
		try { await loadNames(); } finally { nameRerolling = false; }
	}

	async function rerollMarginalia() {
		marginaliaRerolling = true;
		try { await loadMarginalia(); } finally { marginaliaRerolling = false; }
	}

	// Fetched once per mount — an assetType change (rare; callers generally
	// mount a fresh form per creation flow) simply keeps the first pool.
	let suggFetched = false;
	$effect(() => {
		if (suggFetched) return;
		suggFetched = true;
		loadNames();
		loadMarginalia();
	});
</script>

<div class="acf">
	<div class="acf-preview">
		<div class="acf-badge">
			<AssetTypeIcon type={assetType} size={16} />
			<span>{typeLabels[assetType]}</span>
		</div>
		<div class="acf-name" class:filled={!!name.trim()}>
			{name.trim() || 'Unnamed'}
		</div>
		<div class="m-tile" class:empty={!marginalia.trim()}>
			{marginalia.trim() || '—'}
		</div>
	</div>

	<section class="acf-section">
		<p class="acf-label">{nameLabel}</p>
		<SuggestionPicker
			suggestions={nameSuggestions}
			bind:value={name}
			loading={nameSuggLoading}
			placeholder={namePlaceholder}
			maxlength={TEXT_LIMITS.NAME}
			onReroll={rerollNames}
			rerolling={nameRerolling}
			{disabled}
		/>
	</section>

	<section class="acf-section">
		<p class="acf-label">{marginaliaLabel}</p>
		<SuggestionPicker
			suggestions={marginaliaSuggestions}
			bind:value={marginalia}
			loading={marginaliaSuggLoading}
			placeholder={marginaliaPlaceholder}
			maxlength={TEXT_LIMITS.MARGINALIA}
			multiline
			onReroll={rerollMarginalia}
			rerolling={marginaliaRerolling}
			{disabled}
		/>
	</section>
</div>

<style>
	.acf {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.acf-preview {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
	}

	/* The type, as words with its icon. Not a badge: it can't be pressed. */
	.acf-badge {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--color-text-secondary);
	}

	/* The name as it will read on the card, which is the card's own title and so
	   upright. Until one is typed it says "Unnamed" in faint upright text, like
	   an empty state: a placeholder and nothing more. */
	.acf-name {
		min-height: var(--size-tap);
		width: 100%;
		max-width: 320px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		justify-content: center;
		text-align: center;
		padding: 0 var(--space-3);
		font-size: var(--text-body);
		color: var(--color-text-faint);
		overflow-wrap: anywhere;
	}
	.acf-name.filled {
		font-style: normal;
		color: var(--color-text);
	}

	.acf-preview .m-tile {
		width: 100%;
		max-width: 320px;
		box-sizing: border-box;
		justify-content: center;
		text-align: center;
	}

	/* A small-capitals label: the heading of the field below it. */
	.acf-label {
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--color-text-gold);
		margin: 0 0 var(--space-1);
	}
</style>
