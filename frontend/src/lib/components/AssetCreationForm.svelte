<!-- AssetCreationForm.svelte
  Shared "name + one marginalia" authoring form for every player-created
  asset. A blank asset (no marginalia) is unbreakable and indestructible, so
  every creation route requires exactly one marginalia alongside the name —
  see adr/ASSET_CREATION_MARGINALIA_PLAN.md.

  Headed by a sub-heading that says what is being made ("[glyph] NEW PEER"),
  then the fields: two SuggestionPicker sections, the name and the first
  marginalia. There is no preview card: the fields are the form. No internal
  submit button and no forced fill order — the caller owns the CTA and gates
  it on `name.trim() && marginalia.trim()`.

  `fixedName` is a name already decided (a pre-roll's draft): it is drawn as
  plain text under the heading in place of the name field, and submitted
  unchanged. `heading={false}` drops the sub-heading for a caller whose step
  title already names the asset (the Prologue claim sheet).
-->
<script lang="ts">
	import type { AssetType } from '#lib/api/index.js';
	import { getAssetSuggestions } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AssetTypeIcon from './AssetTypeIcon.svelte';
	import SuggestionPicker from './SuggestionPicker.svelte';
	import HelpMark from './HelpMark.svelte';
	import { assetNamePlaceholder } from '#lib/assets/assetNamePlaceholder.js';
	import '#lib/components/shared/subHeading.css';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	interface Props {
		gameID: number | string;
		assetType: AssetType;
		name: string;
		marginalia: string;
		disabled?: boolean;
		/** Field prompts. The defaults are plain labels; a caller with its own
		 *  words (the Closing's "The title, in your words") passes them. */
		nameLabel?: string;
		marginaliaLabel?: string;
		/** The marginalia's placeholder. The name's is never passed: it always says the asset's type
		 *  (assetNamePlaceholder). Worth overriding where the marginalia slot has a
		 *  specific job — the Prologue's extra peer writes a claimed title into
		 *  it, not a free note — so the generic prompt would misdescribe it. */
		marginaliaPlaceholder?: string;
		/** The asset goes to another player (Propose Decree's resource, Spread Propaganda's artifact
		 *  and Host Festivity's introduced peer, when the plan's assets go elsewhere): the default
		 *  placeholder says "the", not "your". */
		forOther?: boolean;
		/** A name already decided: drawn as text, not as a field, and submitted as is. */
		fixedName?: string;

		heading?: boolean;
	}

	let {
		gameID,
		assetType,
		name = $bindable(''),
		marginalia = $bindable(''),
		disabled = false,
		nameLabel = 'Name',
		marginaliaLabel = 'First marginalia',
		marginaliaPlaceholder = 'A description, a function, a fun fact, or something more poetic…',
		forOther = false,
		fixedName = undefined,
		heading = true,
	}: Props = $props();

	const typeLabels: Record<AssetType, string> = {
		peer: 'Peer',
		holding: 'Holding',
		artifact: 'Artifact',
		resource: 'Resource',
	};

	// A decided name is the name submitted, whatever the field held before.
	$effect(() => {
		if (fixedName !== undefined) name = fixedName;
	});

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
		try {
			await loadNames();
		} finally {
			nameRerolling = false;
		}
	}

	async function rerollMarginalia() {
		marginaliaRerolling = true;
		try {
			await loadMarginalia();
		} finally {
			marginaliaRerolling = false;
		}
	}

	// Fetched once per mount — an assetType change (rare; callers generally
	// mount a fresh form per creation flow) simply keeps the first pool.
	let suggFetched = false;
	$effect(() => {
		if (suggFetched) return;
		suggFetched = true;
		void loadNames(); // catches its own errors
		void loadMarginalia(); // catches its own errors
	});
</script>

<div class="acf">
	{#if heading}
		<p class="sub-heading acf-heading">
			<span class="acf-glyph"><AssetTypeIcon type={assetType} size={16} /></span>
			<span>New {typeLabels[assetType].toLowerCase()}</span>
		</p>
	{/if}

	{#if fixedName !== undefined}
		<p class="acf-fixed-name">{fixedName}</p>
	{:else}
		<section class="acf-section">
			<p class="acf-label">{nameLabel}</p>
			<SuggestionPicker
				suggestions={nameSuggestions}
				bind:value={name}
				loading={nameSuggLoading}
				placeholder={assetNamePlaceholder(assetType, forOther)}
				maxlength={TEXT_LIMITS.NAME}
				onReroll={rerollNames}
				rerolling={nameRerolling}
				{disabled}
			/>
		</section>
	{/if}

	<section class="acf-section">
		<!-- The "?" goes beside this label whatever it says (the Closing renames it): what an asset's
		     marginalia is, is the Assets tab. The name's label has none. 56×28: the label is a 21px
		     line with 4px under it before the field, so a box centred on it clears the field by half
		     a pixel at 28 and no more; the row does not grow (the board's 56×36 would cover the
		     field). -->
		<div class="acf-label-row">
			<p class="acf-label">{marginaliaLabel}</p>
			<HelpMark tab="assets" topic="assets" width={56} height={28} />
		</div>
		<RecordField left>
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
		</RecordField>
	</section>
</div>

<style>
	.acf {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* The sub-heading with its type glyph in front. Deep gold, like the words:
	   the glyph takes --color-text-gold, the same colour. */
	.acf-heading {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.acf-glyph {
		display: inline-flex;
	}
	.acf-glyph :global(.type-icon) {
		color: var(--color-text-gold);
	}

	/* A decided name: plain upright text, the name the caller already has. */
	.acf-fixed-name {
		margin: 0;
		font-size: var(--text-body);
		font-style: normal;
		color: var(--color-text);
		overflow-wrap: anywhere;
	}

	/* A field's prompt: a label, not a heading. */
	.acf-label {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		margin: 0 0 var(--space-1);
	}
	/* The row takes the label's margin, so the label's own is dropped inside it. */
	.acf-label-row {
		display: flex;
		align-items: center;
		margin: 0 0 var(--space-1);
	}
	.acf-label-row .acf-label {
		margin: 0;
	}
</style>
