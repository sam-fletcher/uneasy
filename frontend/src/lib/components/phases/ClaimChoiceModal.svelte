<!--
  Step-ledger claim modal for a Prologue choice (Session 3 of
  adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md). The player drafts:
    1. The sheet-derived asset's text (blank; placeholder hints only).
    2. (titles) A title marginalia for their main character.
    2. (laws_rumors) A public-record entry.
    3. For each fresh card: a multiple-choice picker (3 unused examples + Custom).
       Cards already owned by another player become pre-completed take rows —
       no text needed.

  Each step collapses to a one-line summary once its trim checks pass; the
  rulebook allows the steps in any order, so any header can be tapped open
  at any time. Navigation between steps is explicit — a Next button in the
  open step's body — never reactive: an earlier draft auto-advanced the
  moment a step's trim check passed, which collapsed steps after a single
  keystroke and made completed steps impossible to reopen.

  Submits everything in a single choosePrologue call, unchanged.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import TakeStepTitle from './prologue/TakeStepTitle.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/trackCode.css';
	import {
		choosePrologue,
		getPrologueCardSuggestions,
		type PrologueSheet,
		type PrologueSheetType,
		type PlayerCardRow,
		type AssetType,
		type Asset,
		type Player,
	} from '#lib/api/index.js';
	import type { PrologueClaimOutcome } from '#lib/prologue/claimApply.js';
	import SuggestionPicker from '../SuggestionPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { assetTypeFor, assetTypeLabel, stealPreview, trackCode } from '#lib/prologue/choosing.js';
	import { deriveClaimSteps, toggleStep } from '#lib/prologue/claimSteps.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { dismissOnBack } from '#lib/dismissOnBack.svelte.js';

	interface Props {
		gameID: string;
		sheet: PrologueSheet;
		choice: PrologueSheet['choices'][number];
		cards: PlayerCardRow[];
		assets: Asset[];
		players: Player[];
		currentPlayerID: number | null;
		onClose: () => void;
		/** Receives the server's claim outcome so the view can apply it in
		 *  place (see #lib/prologue/claimApply) rather than refetch. */
		onSubmitted: (outcome: PrologueClaimOutcome) => void;
	}

	let { gameID, sheet, choice, cards, assets, players, currentPlayerID, onClose, onSubmitted }: Props = $props();

	// The parent only mounts this while a claim is open, so being mounted *is*
	// the open state. Back cancels the claim — the same thing the × and the
	// backdrop already do in one tap, and far better than the alternative it
	// replaces, which was leaving the table mid-claim.
	dismissOnBack(
		() => true,
		() => onClose(),
	);

	const isTitles = $derived(sheet.type === 'titles');
	const isLawsRumors = $derived(sheet.type === 'laws_rumors');
	const isLaw = $derived(choice.name.toLowerCase().includes('law'));

	type CardSlot = {
		suit: string;
		value: string;
		isTake: boolean;
		suggestions: string[];
		/** The chosen text — a picked suggestion or a custom entry. */
		text: string;
	};

	function isCardTaken(suit: string, value: string): boolean {
		return cards.some((c) => c.card_suit === suit && c.card_value === value);
	}

	/** A card you already hold. Still a take step (nothing to author), but the
	 *  claim transfers nothing — PROLOGUE_RULES.md only takes from *another*
	 *  player, and the server no-ops a self-take — so the wording must not
	 *  offer to take it from yourself. Card pairs repeat across tiles, so this
	 *  comes up routinely once you've claimed a tile or two. */
	function isCardMine(suit: string, value: string): boolean {
		return cards.some((c) => c.card_suit === suit && c.card_value === value && c.player_id === currentPlayerID);
	}

	function cardStepKey(suit: string, value: string): string {
		return `card:${suit}::${value}`;
	}

	/** Whose asset a take step takes: the holder of the card, when that is someone else and
	 *  is on the roster; null for a card that is mine, fresh, or held by a player not found.
	 *  Titles a take step (Round 3, decision 7) — stealPreview answers the same question but
	 *  also resolves the asset, which the title doesn't need and the summary already does.
	 *  The one place the title's holder is decided: the string title (`steps`, also used in
	 *  "Still need: …") and the markup that draws the name in colour both read it. */
	function takeHolder(slot: { suit: string; value: string; isTake: boolean }): Player | null {
		if (!slot.isTake || isCardMine(slot.suit, slot.value)) return null;
		const holder = cards.find((c) => c.card_suit === slot.suit && c.card_value === slot.value);
		return holder ? (players.find((p) => p.id === holder.player_id) ?? null) : null;
	}

	// Editable form state. Initialized empty and seeded by the effect below
	// so the seed re-runs if the parent ever reuses this modal for a
	// different choice (Svelte 5 was warning that $state(propValue) only
	// captures the initial prop value, not a reactive reference).
	let assetText = $state('');
	let assetMarginalia = $state('');
	let marginaliaText = $state('');
	let lawOrRumorText = $state('');
	let cardSlots = $state<CardSlot[]>([]);

	// Which step is currently expanded for editing; null = all collapsed.
	let openStepKey = $state<string | null>(null);

	const choiceAssetType = $derived(sheet.choice_asset_type.toLowerCase() as AssetType);

	// Reset the form whenever the choice changes (including on first mount).
	// Tracking the choice name lets us avoid clobbering user edits on
	// unrelated re-renders that pass the same choice through.
	let seededFor = '';
	$effect(() => {
		if (seededFor === choice.name) return;
		// Start blank so the player must author a real name — the old
		// `[choice.name]` defaults persisted literal "[The Monarch]" when left
		// unedited (ADR-007 §7). Placeholders below hint without submitting.
		assetText = '';
		assetMarginalia = '';
		marginaliaText = '';
		lawOrRumorText = '';
		cardSlots = choice.cards.map((c) => ({
			suit: c.suit,
			value: c.value,
			isTake: isCardTaken(c.suit, c.value),
			suggestions: [],
			text: '',
		}));
		// The asset step is always first and always starts incomplete.
		openStepKey = 'asset';
		seededFor = choice.name;
	});

	let loadingSuggestions = $state(true);
	let submitting = $state(false);
	let error = $state('');
	let claimBlockedReason = $state('');

	async function loadSuggestions() {
		loadingSuggestions = true;
		try {
			for (const slot of cardSlots) {
				if (slot.isTake) continue;
				const res = await getPrologueCardSuggestions(gameID, slot.suit);
				slot.suggestions = res.suggestions;
			}
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not load name suggestions.';
		} finally {
			loadingSuggestions = false;
		}
	}

	$effect(() => {
		void loadSuggestions(); // catches its own errors
	});

	// Reroll is per-slot: two card steps of the same suit draw on one pool but
	// are named independently, so refetching one must not disturb the other.
	let rerollingSlotKey = $state<string | null>(null);

	async function rerollCardSuggestions(slot: CardSlot) {
		rerollingSlotKey = cardStepKey(slot.suit, slot.value);
		try {
			const res = await getPrologueCardSuggestions(gameID, slot.suit);
			slot.suggestions = res.suggestions;
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not load name suggestions.';
		} finally {
			rerollingSlotKey = null;
		}
	}

	// (No local suit→type map any more: it was a second copy of SUIT_MEANINGS,
	// and choosing.ts's assetTypeLabel is the table the tiles, the legend and
	// the sheet headers all read. No suitColor either — the modal drew a
	// red/black card face, and suits have left the app entirely.)

	const marginaliaStep = $derived(
		isTitles
			? { title: "Your main character's title", text: marginaliaText }
			: isLawsRumors
				? { title: `A new ${isLaw ? 'law' : 'rumor'}`, text: lawOrRumorText }
				: null,
	);

	// A card step is titled by the asset TYPE it makes ("Your new holding") and
	// chipped with the track CODE it feeds ("POW") — the markup renders the
	// chip in front of the title. Type + code is the whole of what the suit
	// used to alias, and the tiles that led here are labelled the same way, so
	// the modal is naming the slot the player just tapped.
	//
	// Three titles, not two (Round 3, decision 7). A card another player holds
	// used to read "Your new holding", which was wrong twice: the asset isn't
	// new — you're transferring one that already carries someone else's name
	// and marginalia — and the string was byte-identical to a MAKE step's, so
	// on a two-card tile the ledger's two most different rows wore the same
	// label. "dave's holding" is true, and a name where the other rows say
	// "Your new" makes the two kinds of row tell apart at a glance.
	const steps = $derived(
		deriveClaimSteps({
			assetTitle: `Your new ${sheet.choice_asset_type}`,
			assetText,
			assetMarginalia,
			marginalia: marginaliaStep,
			cards: cardSlots.map((slot) => {
				const type = assetTypeLabel(slot.suit);
				// Mine first: it's a subset of isTake, and you can't take from
				// yourself (takeHolder is null for it). A holder not on the roster
				// can't be named, so that step falls back to "Your new".
				const holder = takeHolder(slot);
				return {
					key: `${slot.suit}::${slot.value}`,
					title: isCardMine(slot.suit, slot.value)
						? `Your ${type}`
						: holder
							? `${holder.display_name}'s ${type}`
							: `Your new ${type}`,
					isTake: slot.isTake,
					text: slot.text,
				};
			}),
		}),
	);

	const doneCount = $derived(steps.filter((s) => s.complete).length);
	const ready = $derived(steps.length > 0 && doneCount === steps.length);

	// A stale "Still need…" note would mislead once the player keeps editing,
	// so any draft change (anything that re-derives the steps) clears it.
	$effect(() => {
		void steps;
		claimBlockedReason = '';
	});

	// Pressing the open step shuts it (null = all collapsed is a state the form
	// already allows), so the up chevron on the open step means what it says.
	function pressStep(key: string) {
		openStepKey = toggleStep(openStepKey, key);
	}

	/** The step the Next button should jump to from `key`: the next incomplete
	 *  step below it, wrapping back to earlier incomplete ones; null when
	 *  everything else is done (Next becomes Done and just collapses). */
	function nextIncompleteAfter(key: string) {
		const idx = steps.findIndex((x) => x.key === key);
		return steps.slice(idx + 1).find((x) => !x.complete) ?? steps.find((x) => !x.complete && x.key !== key) ?? null;
	}

	async function submit() {
		if (!ready || submitting) return;
		submitting = true;
		error = '';
		try {
			const card_assets = cardSlots
				.filter((s) => !s.isTake)
				.map((s) => ({
					suit: s.suit,
					value: s.value,
					text: s.text.trim(),
				}));
			const outcome = await choosePrologue(gameID, {
				sheet_type: sheet.type as PrologueSheetType,
				choice_name: choice.name,
				asset_text: assetText.trim(),
				asset_marginalia: [assetMarginalia.trim()],
				marginalia_text: isTitles ? marginaliaText.trim() : undefined,
				law_or_rumor_text: isLawsRumors ? lawOrRumorText.trim() : undefined,
				card_assets,
			});
			onSubmitted(outcome);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not submit your choice.';
		} finally {
			submitting = false;
		}
	}

	function onClaimClick() {
		if (submitting) return;
		if (!ready) {
			const missing = steps.filter((s) => !s.complete).map((s) => s.title);
			claimBlockedReason = `Still need: ${missing.join(', ')}.`;
			return;
		}
		void submit(); // catches its own errors
	}
</script>

<div class="modal-backdrop backdrop" onclick={onClose} role="presentation"></div>
<div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="claim-modal-heading">
	<header>
		<h3 id="claim-modal-heading">{choice.name}</h3>
		<button class="modal-close" onclick={onClose} aria-label="Cancel">×</button>
	</header>

	<div class="modal-sheet-scroll">
		{#if error}<ErrorText message={error} />{/if}

		{#if choice.description}
			<p class="choice-desc">{choice.description}</p>
		{/if}

		<div class="step-ledger">
			{#each steps as step, idx (step.key)}
				{#if step.isTake}
					{@const slot = cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key)}
					{@const preview = slot ? stealPreview(slot.suit, slot.value, cards, assets, players) : null}
					{@const holder = slot ? takeHolder(slot) : null}
					<!-- A take is a finished step from the start (ruled 2026-12-01), so it wears
					     the done tick: the same marker a done disclosure step shows, drawn by
					     `.step.done .step-marker`. It is a plain row, not a disclosure, so it
					     has no caret and no aria-expanded. -->
					<section class="step take done">
						<span class="step-marker">✓</span>
						{#if slot}
							<span class="track-code">{trackCode(slot.suit)}</span>
						{/if}
						<!-- The title is a string (`step.title`, also used in "Still need: …"), so a
						     take with a named holder draws "<holder>'s <type>" here, the name in their
						     colour. The holder comes from takeHolder, the same call that built the
						     string, so the two can't disagree. -->
						<span class="step-title">
							{#if slot}<span class="step-glyph">
									<AssetTypeIcon type={assetTypeFor(slot.suit)} size={16} />
								</span>{/if}<TakeStepTitle {holder} type={slot ? assetTypeLabel(slot.suit) : ''} title={step.title} />
						</span>
						<span class="step-summary">
							—
							{#if preview && preview.ownerID === currentPlayerID}
								{#if preview.assetName}
									you already hold <AssetName name={preview.assetName} />; nothing to take.
								{:else}
									already yours; nothing to take.
								{/if}
							{:else if preview?.assetName}
								<!-- No "from {preview.ownerName}": the title now names the
								     holder, so the summary is free to be only the
								     transaction (Round 3, decision 7). -->
								you take <AssetName name={preview.assetName} />.
							{:else if preview}
								<!-- The holder's linked asset didn't resolve (destroyed, or
								     not found), so there's no name to promise — but the
								     title has already said whose it is, and "already held
								     by X" would just repeat it. -->
								you take it with this tile.
							{/if}
						</span>
					</section>
				{:else}
					{@const isOpen = openStepKey === step.key}
					{@const nextStep = nextIncompleteAfter(step.key)}
					{@const cardSlot =
						step.kind === 'card' ? cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key) : null}
					<section class="step disclosure" class:open={isOpen} class:done={step.complete} class:has-body={isOpen}>
						<button
							type="button"
							class="tap-row step-header"
							aria-expanded={isOpen}
							aria-controls={`step-body-${idx}`}
							onclick={() => pressStep(step.key)}
						>
							<span class="step-marker">{step.complete ? '✓' : idx + 1}</span>
							{#if cardSlot}
								<span class="track-code">{trackCode(cardSlot.suit)}</span>
							{/if}
							<span class="step-title">
								{#if step.kind === 'asset'}<span class="step-glyph">
										<AssetTypeIcon type={choiceAssetType} size={16} />
									</span>{:else if cardSlot}<span class="step-glyph">
										<AssetTypeIcon type={assetTypeFor(cardSlot.suit)} size={16} />
									</span>{/if}{step.title}
							</span>
							{#if !isOpen && step.complete}
								<span class="step-summary">{step.summary}</span>
							{/if}
							<span class="step-mark"><RowMark kind="caret" open={isOpen} /></span>
						</button>

						<!-- The body is always mounted and only hidden when the step is shut, so a
						     shut step keeps its state: the suggestion picker's reroll position and
						     the asset step's fetched pools survive a close and reopen (the owner
						     reported the reroll resetting when another step was opened). Don't
						     make this an if block again: that unmounts the body on close. -->
						<div class="step-body disclosure-body" id={`step-body-${idx}`} hidden={!isOpen}>
							{#if step.kind === 'asset'}
								<AssetCreationForm
									{gameID}
									assetType={choiceAssetType}
									bind:name={assetText}
									bind:marginalia={assetMarginalia}
									disabled={submitting}
									heading={false}
								/>
							{:else if step.kind === 'marginalia' && isTitles}
								<label class="field">
									<textarea
										rows="1"
										bind:value={marginaliaText}
										placeholder={choice.name}
										maxlength={TEXT_LIMITS.MARGINALIA}></textarea>
									<span class="hint">Adds 1 marginalia to your main character.</span>
								</label>
							{:else if step.kind === 'marginalia' && isLawsRumors}
								<label class="field">
									<textarea
										rows="2"
										bind:value={lawOrRumorText}
										placeholder={isLaw ? 'Describe the law' : 'Describe the rumor'}
										maxlength={TEXT_LIMITS.LONG_TEXT}></textarea>
									<span class="hint">
										Whatever you write can only be disputed by another {isLaw ? 'law' : 'rumor'}.
									</span>
								</label>
							{:else if step.kind === 'card' && cardSlot}
								<SuggestionPicker
									suggestions={cardSlot.suggestions}
									bind:value={cardSlot.text}
									loading={loadingSuggestions}
									placeholder={`Name your ${assetTypeLabel(cardSlot.suit)}`}
									maxlength={TEXT_LIMITS.NAME}
									onReroll={() => rerollCardSuggestions(cardSlot)}
									rerolling={rerollingSlotKey === cardStepKey(cardSlot.suit, cardSlot.value)}
									disabled={submitting}
								/>
							{/if}

							<div class="step-next">
								<button
									type="button"
									class="action-btn secondary"
									onclick={() => (openStepKey = nextStep?.key ?? null)}
								>
									{nextStep ? 'Next' : 'Done'}
								</button>
							</div>
						</div>
					</section>
				{/if}
			{/each}
		</div>
	</div>

	<footer class="modal-sheet-footer">
		{#if claimBlockedReason}
			<p class="muted-text small" role="status">{claimBlockedReason}</p>
		{/if}
		<div class="footer-buttons">
			<button class="action-btn secondary" onclick={onClose} disabled={submitting}>Cancel</button>
			<button
				type="button"
				class="action-btn primary"
				class:claim-blocked={!ready}
				aria-disabled={!ready || submitting}
				onclick={onClaimClick}
			>
				{submitting ? '…' : `Claim (${doneCount} of ${steps.length} done)`}
			</button>
		</div>
	</footer>
</div>

<style>
	.backdrop {
		z-index: 95;
	}
	header {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-4) var(--space-4) 0;
	}
	h3 {
		color: var(--color-text-gold);
		margin: 0;
		font-size: var(--text-heading);
		font-weight: 400;
	}

	.choice-desc {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}

	/* The steps are a list of disclosure rows (tapRow.css): a hairline between
	   them, no box and no fill, and the line under an open step moves under its
	   form. */
	.step-ledger {
		display: flex;
		flex-direction: column;
	}

	.step.take {
		border-bottom: 1px solid var(--color-border);
		padding: var(--space-3) 0;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.step.take .step-title {
		color: var(--color-text);
		font-weight: 600;
	}

	.step-header {
		width: 100%;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text);
		font-size: var(--text-body);
	}
	.step.done:not(.open) .step-header {
		color: var(--color-text-secondary);
	}
	/* The step's number, or a tick once it is done. A square, not a circle: a
	   filled circle is a status dot and nothing else, and this answers "which
	   one". */
	.step-marker {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		width: 24px;
		height: 24px;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-piece);
		color: var(--color-text-gold);
		font-size: var(--text-label);
	}
	.step.done .step-marker {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-bg);
	} /* copy-keeps: ink */
	.step-title {
		color: var(--color-text-gold);
		flex-shrink: 0;
	}
	/* The type's glyph in front of a step's title, in the title's own colour. */
	.step-glyph {
		display: inline-flex;
		vertical-align: middle;
		margin-right: var(--space-1);
	}
	.step-glyph :global(.type-icon) {
		color: inherit;
	}
	.step.done:not(.open) .step-title {
		color: var(--color-text);
	}
	.step-summary {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.step.take .step-summary {
		white-space: normal;
	}
	/* Pushed to the far end whether or not a summary sits before it. */
	.step-mark {
		display: inline-flex;
		margin-left: auto;
	}

	.step-next {
		display: flex;
		justify-content: flex-end;
		margin-top: var(--space-3);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.hint {
		font-size: var(--text-label);
		color: var(--color-text-secondary);
	}

	textarea {
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		padding: var(--space-2);
		font-size: var(--text-body);
		font-family: inherit;
	}

	.footer-buttons {
		display: flex;
		gap: var(--space-3);
		justify-content: flex-end;
	}

	/* Disabled-but-tappable (style guide): the Claim button stays clickable
	   past the point where `ready` is false so a tap can explain which steps
	   remain, rather than silently swallowing the tap — mirrors ShakeUpView's
	   cost-floor reduce button and PlanPanel's ineligible-card treatment. */
	.action-btn.claim-blocked {
		cursor: not-allowed;
		opacity: 0.4;
	}
</style>
