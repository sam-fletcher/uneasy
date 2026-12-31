<!--
  Step-ledger claim modal for a Prologue choice (Session 3 of
  adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md). The player drafts, in this order (the sheet's steps can be opened in any order):
    1. (titles) A title marginalia for their main character.
    1. (laws_rumors) A public-record entry: the law or rumor, named after its tile.
    2. The sheet-derived asset the claim gives them (blank; placeholder hints only). It is the
       first step on Hailing From, which has no step 1: "A holding in your homeland".
    3. For each card, by what the claim would do with it (choosing.ts, slotOutcome):
         make — a multiple-choice picker (3 unused examples + Custom);
         take — a step of its own: another player holds it, and the taker writes why this tile lets
                them take that asset, in a required box with no suggestions (the owner wants their
                own ideas). The one exception is an asset that already holds four marginalia
                (a game parked across the deploy): no box, a line saying so;
         no asset — a pre-completed row: the card is yours or was made or moved this round, so
                the slot makes and takes nothing and you gain points on every track (ALL).
       A heart that makes or takes is a peer, and its step also asks which track it serves on
       (three chips that finish "<peer> serves you in…"), sealed from everyone else until the
       round ends. A made peer then writes how it serves, in a marginalia (the box appears once a
       track is picked, because its question names the track); a take adds only its own note.
       The sheet shows what the table was when it opened (`shown`), and does not follow it: a
       row that turned from a make into a slot with no asset while its name was being typed would skip a choice
       the player was making, so the change is announced instead, by the server's refusal.

  Each step collapses to a one-line summary once its trim checks pass; the
  rulebook allows the steps in any order, so any header can be tapped open
  at any time. Navigation between steps is explicit — a Next button in the
  open step's body — never reactive: an earlier draft auto-advanced the
  moment a step's trim check passed, which collapsed steps after a single
  keystroke and made completed steps impossible to reopen.

  Submits everything in a single choosePrologue call, with the outcome it shows for each card.
  The server refuses the claim (409, "This tile changed while you were choosing.") if any
  card's outcome under its lock differs. The sheet stays open on a refusal and nothing typed is
  cleared, a make's name included: the page reloads the table, the sheet takes a fresh snapshot,
  and its rows now say what is true. A make that has become a slot with no asset keeps its name in memory, so it
  is there again if the slot turns back into a make before the sheet closes. A take's note is
  kept the same way: it stays through a refusal, and if the slot comes to bring no asset it stays in memory
  and comes back if the slot is a take of the same asset again.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import TakeStepTitle from './prologue/TakeStepTitle.svelte';
	import TakeNoteField from './prologue/TakeNoteField.svelte';
	import PeekLayer from '#lib/components/peek/PeekLayer.svelte';
	import { provideAssetPeekLayer } from '#lib/peek/assetPeek.svelte.js';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/trackCode.css';
	import PeerTrackPick from './prologue/PeerTrackPick.svelte';
	import {
		choosePrologue,
		getPrologueCardSuggestions,
		type PrologueSheet,
		type PlayerCardRow,
		type Asset,
		type Player,
	} from '#lib/api/index.js';
	import type { PrologueClaimOutcome } from '#lib/prologue/claimApply.js';
	import { onMount, untrack } from 'svelte';
	import SuggestionPicker from '../SuggestionPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { ALL_CODE, assetTypeFor, assetTypeLabel, stealPreview, trackCode } from '#lib/prologue/choosing.js';
	import { assetNamePlaceholder } from '#lib/assets/assetNamePlaceholder.js';
	import { ClaimSheet, cardStepKey } from '#lib/prologue/claimSheet.svelte.js';
	import { takeQuestionTile } from '#lib/prologue/takeQuestion.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { dismissOnBack } from '#lib/sheets/dismissOnBack.svelte.js';
	import { provideSheetHost } from '#lib/sheets/sheetHost.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	// This sheet covers the whole screen, whatever column it was opened from: a "?" in it opens
	// Help over the screen too, so Help covers the sheet under it instead of a column beside it.
	provideSheetHost(() => null);

	// Names in the sheet open their peek inside it: the typing in its boxes stays where it is.
	const peekLayer = provideAssetPeekLayer();
	let backdropEl = $state<HTMLElement>();

	interface Props {
		gameID: string;
		sheet: PrologueSheet;
		choice: PrologueSheet['choices'][number];
		cards: PlayerCardRow[];
		assets: Asset[];
		players: Player[];
		currentPlayerID: number | null;
		/** The open round: whether a held card can be taken depends on it. */
		round: number;
		onClose: () => void;
		/** A claim was refused with a 409: the table moved under the sheet. The page reloads
		 *  the table (the returned promise settles when it has), and the sheet then re-reads it. */
		onStale?: () => Promise<void>;
		/** Who has claimed this tile (the page's claim list), null while free: asked after a refusal. */
		tileClaimedBy?: number | null;
		/** Receives the server's claim outcome so the view can apply it in
		 *  place (see #lib/prologue/claimApply) rather than refetch. */
		onSubmitted: (outcome: PrologueClaimOutcome) => void;
	}

	let {
		gameID,
		sheet,
		choice,
		cards,
		assets,
		players,
		currentPlayerID,
		round,
		tileClaimedBy = null,
		onClose,
		onStale,
		onSubmitted,
	}: Props = $props();

	const uid = $props.id();

	// The parent only mounts this while a claim is open, so being mounted *is*
	// the open state. Back cancels the claim — the same thing the × and the
	// backdrop already do in one tap, and far better than the alternative it
	// replaces, which was leaving the table mid-claim.
	dismissOnBack(
		() => true,
		() => onClose(),
	);

	// Everything the sheet knows and does is in `claim` (lib/prologue/claimSheet.svelte.ts): what it
	// shows and when that is re-read, the steps, the claim, the retry after a refusal. This file
	// draws it and binds to it. The getters hand the module each prop live, as it was read here.
	const claim = new ClaimSheet(
		{
			get gameID() {
				return gameID;
			},
			get sheet() {
				return sheet;
			},
			get choice() {
				return choice;
			},
			get cards() {
				return cards;
			},
			get assets() {
				return assets;
			},
			get players() {
				return players;
			},
			get currentPlayerID() {
				return currentPlayerID;
			},
			get round() {
				return round;
			},
			get tileClaimedBy() {
				return tileClaimedBy;
			},
		},
		{
			suggestions: getPrologueCardSuggestions,
			choose: choosePrologue,
			refresh: async () => {
				await onStale?.();
			},
			submitted: (outcome) => onSubmitted(outcome),
		},
	);

	/** The tile as the take note's question names it: "being the Monarch", "growing up in the
	 *  Capital", "the Useless Law" (one frame per sheet; prologue/takeQuestion.ts). */
	const qTile = $derived(takeQuestionTile(sheet.type, choice.name));

	const steps = $derived(claim.steps);

	// Starts the form blank, and again if the parent reuses this modal for a different choice.
	// An effect, here and not in `claim`. `claim` could hold it (it is built during this setup, where
	// an effect may be created), but a unit test cannot run an effect, so `claim` has none and the
	// one effect lives where it is tested by e2e instead.
	$effect(() => {
		const id = choice.id;
		untrack(() => claim.seedFor(id));
	});

	// Saves what is typed as it is typed. Declared after the seeding above, so it never
	// writes a blank form over the saved one.
	$effect(() => claim.save());

	// Once, when the sheet opens, after the effect above has seeded the slots. Not an effect: it
	// must not re-run, and so reshuffle the example under the player's thumb, when anything it
	// happens to read changes. A slot that becomes a make after a refusal is fetched by the
	// refusal's own call (ClaimSheet).
	onMount(() => {
		void claim.loadSuggestions(); // catches its own errors
	});
</script>

<div class="modal-backdrop backdrop" bind:this={backdropEl} onclick={onClose} role="presentation"></div>
<div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="claim-modal-heading">
	<header>
		<h3 id="claim-modal-heading">{choice.name}</h3>
		<button class="modal-close" onclick={onClose} aria-label="Close">×</button>
	</header>

	<div class="modal-sheet-scroll">
		{#if claim.error}<ErrorText message={claim.error} />{/if}

		<!-- Every sheet says what is being claimed: a title in the book's own words, the others in the
		     sheet's own (claim.opening). Not the tile's description, which the tiles draw too. -->
		{#if claim.opening}
			<p class="choice-desc">{claim.opening}</p>
		{/if}

		<div class="step-ledger">
			{#each steps as step, idx (step.key)}
				{#if claim.isPlainRow(step)}
					{const slot = $derived(claim.slotOf(step))}
					{const preview = $derived(
						slot ? stealPreview(slot.suit, slot.value, claim.shown.cards, assets, players) : null,
					)}
					{const holder = $derived(slot ? claim.takeHolder(slot) : null)}
					<!-- A take is a finished step from the start (ruled 2026-12-01), so it wears
					     the done tick: the same marker a done disclosure step shows, drawn by
					     `.step.done .step-marker`. It is a plain row, not a disclosure, so it
					     has no caret and no aria-expanded. -->
					<section class="step take done">
						<span class="step-marker">✓</span>
						{#if slot}
							<span class="track-code">{step.outcome === 'any' ? ALL_CODE : trackCode(slot.suit)}</span>
						{/if}
						<!-- The title is a string (`step.title`, also used in "Still need: …"), so a
						     take with a named holder draws "<holder>'s <type>" here, the name in their
						     colour. The holder comes from takeHolder, the same call that built the
						     string, so the two can't disagree. A slot with nothing to take has no asset, so in the asset icon's place it wears the dash. -->
						<span class="step-title">
							{#if slot && step.outcome === 'take'}<span class="step-glyph">
									<AssetTypeIcon type={assetTypeFor(slot.suit)} size={16} />
								</span>{:else if slot && step.outcome === 'any'}<span class="step-glyph">
									<NoAssetGlyph size={16} />
								</span>{/if}<TakeStepTitle {holder} type={slot ? assetTypeLabel(slot.suit) : ''} title={step.title} />
						</span>
						<span class="step-summary" class:reason={step.outcome === 'any'}>
							{#if step.outcome === 'any'}
								<!-- A card you hold, or one made or moved this round, can be neither made nor
								     taken: the line says why. The code column on the left, where the tracks are
								     shown, reads ALL, because a slot with no asset scores on every track (house
								     rule, DECISIONS "Simultaneous Prologue rounds" and "Points replace ANY: the
								     screens"). -->
								{#if preview && preview.ownerID === currentPlayerID}
									{#if preview.assetName}
										You already hold <AssetName name={preview.assetName} id={preview.assetID} />.
									{:else}
										You already hold this card.
									{/if}
								{:else if preview}
									<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />’s
									{#if preview.assetName}<AssetName name={preview.assetName} id={preview.assetID} />{:else}card{/if}
									is new this round.
								{:else}
									This card is new this round.
								{/if}
							{:else if preview?.assetName}
								<!-- No "from {preview.ownerName}": the title now names the
								     holder, so the summary is free to be only the
								     transaction (Round 3, decision 7). A take reaches this row only when its
								     asset has no room for the taker's note. -->
								— you take <AssetName name={preview.assetName} id={preview.assetID} />. It already holds four
								marginalia, so you add none.
							{:else if preview}
								<!-- The holder's linked asset didn't resolve (destroyed, or
								     not found), so there's no name to promise — but the
								     title has already said whose it is, and "already held
								     by X" would just repeat it. -->
								— you take it with this tile.
							{/if}
						</span>
					</section>
				{:else}
					{const isOpen = $derived(claim.openStepKey === step.key)}
					{const nextStep = $derived(claim.nextIncompleteAfter(step.key))}
					{const cardSlot = $derived(step.kind === 'card' ? claim.slotOf(step) : null)}
					{const takeOf = $derived(cardSlot && step.outcome === 'take' ? claim.takenFor(cardSlot) : null)}
					{const takeHolderOf = $derived(cardSlot && step.outcome === 'take' ? claim.takeHolder(cardSlot) : null)}
					<section class="step disclosure" class:open={isOpen} class:done={step.complete} class:has-body={isOpen}>
						<button
							type="button"
							class="tap-row step-header"
							aria-expanded={isOpen}
							aria-controls={`step-body-${idx}`}
							onclick={() => claim.pressStep(step.key)}
						>
							<span class="step-marker">{step.complete ? '✓' : idx + 1}</span>
							{#if cardSlot}
								<span class="track-code">{trackCode(cardSlot.suit)}</span>
							{/if}
							<span class="step-title">
								{#if step.kind === 'asset'}<span class="step-glyph">
										<AssetTypeIcon type={claim.choiceAssetType} size={16} />
									</span>{:else if cardSlot}<span class="step-glyph">
										<AssetTypeIcon type={assetTypeFor(cardSlot.suit)} size={16} />
									</span>{/if}{#if step.outcome === 'take' && cardSlot}<TakeStepTitle
										holder={takeHolderOf}
										type={assetTypeLabel(cardSlot.suit)}
										title={step.title}
									/>{:else}{step.title}{/if}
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
									assetType={claim.choiceAssetType}
									bind:name={claim.assetText}
									bind:marginalia={claim.assetMarginalia}
									disabled={claim.submitting}
									heading={false}
								/>
							{:else if step.kind === 'marginalia' && claim.isTitles}
								<RecordField left>
									<label class="field">
										<textarea
											rows="1"
											bind:value={claim.marginaliaText}
											placeholder={choice.name}
											maxlength={TEXT_LIMITS.MARGINALIA}
											aria-describedby="{uid}-title-hint"></textarea>
									</label>
									{#snippet hint()}
										<span class="hint" id="{uid}-title-hint">Adds 1 marginalia to your main character.</span>
									{/snippet}
								</RecordField>
							{:else if step.kind === 'marginalia' && claim.isLawsRumors}
								<RecordField left>
									<label class="field">
										<textarea
											rows="2"
											bind:value={claim.lawOrRumorText}
											placeholder={claim.isLaw ? 'Describe the law' : 'Describe the rumor'}
											maxlength={TEXT_LIMITS.LONG_TEXT}
											aria-describedby="{uid}-law-rumor-hint"></textarea>
									</label>
									{#snippet hint()}
										<span class="hint" id="{uid}-law-rumor-hint">
											Whatever you write can only be disputed by another {claim.isLaw ? 'law' : 'rumor'}.
										</span>
									{/snippet}
								</RecordField>
							{:else if step.kind === 'card' && cardSlot && step.outcome === 'take'}
								<!-- The question is filled in for this pair. No suggestions and no reroll: no
								     prewritten line can answer why this tile takes that asset, and the owner wants
								     the players' own ideas (DECISIONS, "Simultaneous Prologue rounds"). -->
								{#if claim.takeNeedsNote(cardSlot)}
									<TakeNoteField
										tile={qTile}
										asset={takeOf}
										holder={takeHolderOf}
										bind:note={cardSlot.note}
										disabled={claim.submitting}
									/>
								{:else if takeOf}
									<span class="hint">
										<AssetName name={takeOf.name} id={takeOf.id} /> already holds four marginalia, so you add none.
									</span>
								{/if}
								{#if claim.gainsPeerFrom(cardSlot)}
									<PeerTrackPick
										name={takeOf?.name ?? ''}
										assetID={takeOf?.id ?? null}
										made={false}
										round={claim.shown.round}
										track={cardSlot.track}
										disabled={claim.submitting}
										onPick={(track) => claim.pickTrack(cardSlot, track)}
									/>
								{/if}
							{:else if step.kind === 'card' && cardSlot}
								<SuggestionPicker
									suggestions={cardSlot.suggestions}
									bind:value={cardSlot.text}
									loading={claim.loadingSuggestions}
									placeholder={assetNamePlaceholder(assetTypeLabel(cardSlot.suit))}
									maxlength={TEXT_LIMITS.NAME}
									onReroll={() => claim.reroll(cardSlot)}
									rerolling={claim.rerollingSlotKey === cardStepKey(cardSlot.suit, cardSlot.value)}
									disabled={claim.submitting}
								/>
								{#if claim.gainsPeerFrom(cardSlot)}
									<PeerTrackPick
										name={cardSlot.text.trim()}
										made={true}
										round={claim.shown.round}
										track={cardSlot.track}
										bind:note={cardSlot.peerNote}
										disabled={claim.submitting}
										onPick={(track) => claim.pickTrack(cardSlot, track)}
									/>
								{/if}
							{/if}

							<div class="step-next">
								<button
									type="button"
									class="action-btn secondary"
									onclick={() => (claim.openStepKey = nextStep?.key ?? null)}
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
		{#if claim.claimBlockedReason}
			<p class="muted-text small" role="status">{claim.claimBlockedReason}</p>
		{/if}
		<div class="footer-buttons">
			<!-- "Close", not "Cancel": the tile keeps what was typed, and elsewhere in the app
			     Cancel throws words away (ruled 2026-12-11). -->
			<button class="action-btn secondary" onclick={onClose} disabled={claim.submitting}>Close</button>
			<button
				type="button"
				class="action-btn primary"
				class:claim-blocked={!claim.ready || claim.tileTaken}
				aria-disabled={!claim.ready || claim.submitting || claim.tileTaken}
				onclick={() => claim.claim()}
			>
				{claim.submitting ? '…' : `Claim (${claim.doneCount} of ${steps.length} done)`}
			</button>
		</div>
	</footer>
	<PeekLayer layer={peekLayer} scrim={() => backdropEl} />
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
	}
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
	.step-glyph :global(.type-icon),
	.step-glyph :global(.no-asset-glyph) {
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
	/* A step with nothing to take puts its reason on the line below the title. */
	.step.take .step-summary.reason {
		flex: 1 0 100%;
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
