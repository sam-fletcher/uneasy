<!--
  Step-ledger claim modal for a Prologue choice (Session 3 of
  adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md). The player drafts:
    1. The sheet-derived asset's text (blank; placeholder hints only).
    2. (titles) A title marginalia for their main character.
    2. (laws_rumors) A public-record entry.
    3. For each card, by what the claim would do with it (choosing.ts, slotOutcome):
         make — a multiple-choice picker (3 unused examples + Custom);
         take — a step of its own: another player holds it, and the taker writes why this tile lets
                them take that asset, in a required box with no suggestions (the owner wants their
                own ideas). The one exception is an asset that already holds four marginalia
                (a game parked across the deploy): no box, a line saying so;
         ANY  — a pre-completed row: the card is yours or was made or moved this round, so
                the slot makes and takes nothing and you keep an ANY (a wild rank, no asset).
       The sheet shows what the table was when it opened (`shown`), and does not follow it: a
       row that turned from a make into an ANY while its name was being typed would skip a choice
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
  and its rows now say what is true. A make that has become an ANY keeps its name in memory, so it
  is there again if the slot turns back into a make before the sheet closes. A take's note is
  kept the same way: it stays through a refusal, and if the slot becomes an ANY it stays in memory
  and comes back if the slot is a take of the same asset again.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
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
	import { tick, untrack } from 'svelte';
	import SuggestionPicker from '../SuggestionPicker.svelte';
	import AssetCreationForm from '../AssetCreationForm.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import {
		ANY_CODE,
		assetTypeFor,
		assetTypeLabel,
		expectedOutcomes,
		isLawTile,
		slotOutcome,
		stealPreview,
		takenAsset,
		trackCode,
		type SlotOutcome,
	} from '#lib/prologue/choosing.js';
	import { deriveClaimSteps, toggleStep } from '#lib/prologue/claimSteps.js';
	import { takeQuestionTile } from '#lib/prologue/takeQuestion.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { dismissOnBack } from '#lib/dismissOnBack.svelte.js';
	import { ApiError } from '#lib/api/client.js';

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
		/** Receives the server's claim outcome so the view can apply it in
		 *  place (see #lib/prologue/claimApply) rather than refetch. */
		onSubmitted: (outcome: PrologueClaimOutcome) => void;
	}

	let { gameID, sheet, choice, cards, assets, players, currentPlayerID, round, onClose, onStale, onSubmitted }: Props =
		$props();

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
	/** The tile as the take note's question names it: "being the Monarch", "growing up in the
	 *  Capital", "the Useless Law" (one frame per sheet; prologue/takeQuestion.ts). */
	const qTile = $derived(takeQuestionTile(sheet.type, choice.name));
	const isLaw = $derived(isLawTile(choice));

	type CardSlot = {
		suit: string;
		value: string;
		suggestions: string[];
		/** The chosen text — a picked suggestion or a custom entry. Kept if the slot stops being a
		 *  make, in case it becomes one again; only a make's text is sent. */
		text: string;
		/** The taker's note on the asset this slot takes. Kept if the slot stops being a take, in case
		 *  it becomes one again; only a take's note is sent. */
		note: string;
		/** The asset `note` was written about: a note for one asset is never sent for another. */
		noteAssetID: number | null;
	};

	/** The table as this sheet shows it: the hands of this tile's cards and the round, copied when
	 *  the sheet opened (and again after a refusal). Everything the sheet says about a card (make,
	 *  take or ANY, whose it is) and the outcomes it sends with the claim read this, never the live
	 *  `cards`: the picker behind the sheet follows the table, the sheet does not. */
	type Taken = { id: number; name: string; noteRoom: boolean };
	type Shown = { cards: PlayerCardRow[]; round: number; taken: Record<string, Taken | null> };
	function snapshot(): Shown {
		return untrack(() => ({
			cards: choice.cards.flatMap((c) =>
				cards.filter((h) => h.card_suit === c.suit && h.card_value === c.value).map((h) => ({ ...h })),
			),
			round,
			// The asset each card links to, as it stood when the sheet opened: its name for the note's
			// question, its id for the note's owner, and whether it still has room for the note.
			taken: Object.fromEntries(choice.cards.map((c) => [cardKey(c), takenAsset(c.suit, c.value, assets)])),
		}));
	}
	let shown = $state<Shown>(snapshot());

	/** What the claim would do with this card, as the sheet shows it: make, take or ANY. */
	function outcomeOf(slot: { suit: string; value: string }): SlotOutcome {
		return slotOutcome(
			shown.cards.find((c) => c.card_suit === slot.suit && c.card_value === slot.value),
			currentPlayerID,
			shown.round,
		);
	}

	function cardKey(slot: { suit: string; value: string }): string {
		return `${slot.suit}::${slot.value}`;
	}

	/** Whether the taker writes a note on this slot's asset: a take whose asset has room for one. */
	function takeNeedsNote(slot: { suit: string; value: string }): boolean {
		return outcomeOf(slot) === 'take' && shown.taken[cardKey(slot)]?.noteRoom !== false;
	}

	/** A note belongs to the asset it was written about. After a fresh snapshot, a slot that takes a
	 *  different asset than its note was written for drops it; one that takes the same asset (again)
	 *  keeps it, and a slot that isn't a take keeps its note in memory. */
	function reconcileNotes() {
		for (const slot of cardSlots) {
			if (outcomeOf(slot) !== 'take') continue;
			const id = shown.taken[cardKey(slot)]?.id ?? null;
			if (slot.noteAssetID != null && slot.noteAssetID !== id) slot.note = '';
			slot.noteAssetID = id;
		}
	}

	function slotOf(step: { key: string }): CardSlot | undefined {
		return cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key);
	}

	/** An ANY, and a take with no note to write, are a plain finished row: nothing to open. A make,
	 *  and a take that asks for its note, are disclosure steps. */
	function isPlainRow(step: { key: string; outcome: SlotOutcome }): boolean {
		if (step.outcome === 'make') return false;
		const slot = slotOf(step);
		return step.outcome === 'any' || !slot || !takeNeedsNote(slot);
	}

	function cardStepKey(suit: string, value: string): string {
		return `card:${suit}::${value}`;
	}

	/** Whose asset a take step takes: the holder of the card, when the slot is a take and the
	 *  holder is on the roster; null for a make, an ANY, or a holder not found. Titles a take step
	 *  (Round 3, decision 7) — stealPreview answers the same question but also resolves the asset,
	 *  which the title doesn't need and the summary already does. The one place the title's holder
	 *  is decided: the string title (`steps`, also used in "Still need: …") and the markup that
	 *  draws the name in colour both read it. */
	function takeHolder(slot: { suit: string; value: string }): Player | null {
		if (outcomeOf(slot) !== 'take') return null;
		const holder = shown.cards.find((c) => c.card_suit === slot.suit && c.card_value === slot.value);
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
	// Tracking the choice id lets us avoid clobbering user edits on
	// unrelated re-renders that pass the same choice through.
	let seededFor = '';
	$effect(() => {
		if (seededFor === choice.id) return;
		shown = snapshot();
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
			suggestions: [],
			text: '',
			note: '',
			noteAssetID: null,
		}));
		reconcileNotes();
		// The asset step is always first and always starts incomplete.
		openStepKey = 'asset';
		seededFor = choice.id;
	});

	let loadingSuggestions = $state(true);
	let submitting = $state(false);
	let error = $state('');
	let claimBlockedReason = $state('');

	/** Fetches names for the slots that are makes and have none yet. */
	async function loadSuggestions() {
		const wanted = cardSlots.filter((s) => outcomeOf(s) === 'make' && s.suggestions.length === 0);
		if (wanted.length === 0) {
			loadingSuggestions = false;
			return;
		}
		loadingSuggestions = true;
		try {
			for (const slot of wanted) {
				const res = await getPrologueCardSuggestions(gameID, slot.suit);
				slot.suggestions = res.suggestions;
			}
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not load name suggestions.';
		} finally {
			loadingSuggestions = false;
		}
	}

	// Once, when the sheet opens. Untracked: it must not re-run, and so reshuffle the example under
	// the player's thumb, when anything it happens to read changes. A slot that becomes a make after
	// a refusal is fetched by the refusal's own call (`submit`).
	$effect(() => {
		untrack(() => void loadSuggestions()); // catches its own errors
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
	// Three titles, not two (Round 3, decision 7), and an ANY has its own. A card another player
	// holds used to read "Your new holding", which was wrong twice: the asset isn't new — you're
	// transferring one that already carries someone else's name and marginalia — and the string was
	// byte-identical to a MAKE step's, so on a two-card tile the ledger's two most different rows wore
	// the same label. "dave's holding" is true, and a name where the other rows say "Your new" makes
	// the two kinds of row tell apart at a glance. A slot that makes and takes nothing names no asset, so
	// its title says what happens to the asset: "Nothing to take". The ANY is left to the code column, where
	// ranks are shown (owner, 2026-12-10).
	const steps = $derived(
		deriveClaimSteps({
			assetTitle: `Your new ${sheet.choice_asset_type}`,
			assetText,
			assetMarginalia,
			marginalia: marginaliaStep,
			cards: cardSlots.map((slot) => {
				const type = assetTypeLabel(slot.suit);
				const outcome = outcomeOf(slot);
				// A holder not on the roster can't be named, so that step falls back to "Your new".
				const holder = takeHolder(slot);
				return {
					key: `${slot.suit}::${slot.value}`,
					title:
						outcome === 'any' ? 'Nothing to take' : holder ? `${holder.display_name}'s ${type}` : `Your new ${type}`,
					outcome,
					text: slot.text,
					needsNote: takeNeedsNote(slot),
					note: slot.note,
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
				.filter((s) => outcomeOf(s) === 'make')
				.map((s) => ({
					suit: s.suit,
					value: s.value,
					text: s.text.trim(),
				}));
			const take_notes = cardSlots
				.filter((s) => takeNeedsNote(s))
				.map((s) => ({ suit: s.suit, value: s.value, text: s.note.trim() }));
			const outcome = await choosePrologue(gameID, {
				sheet_type: sheet.type as PrologueSheetType,
				tile_id: choice.id,
				asset_text: assetText.trim(),
				asset_marginalia: [assetMarginalia.trim()],
				marginalia_text: isTitles ? marginaliaText.trim() : undefined,
				law_or_rumor_text: isLawsRumors ? lawOrRumorText.trim() : undefined,
				card_assets,
				take_notes,
				// What this sheet shows for each card. The server refuses the claim if its own answer
				// differs, which is how a claim made on a table that has just changed is caught.
				expected_outcomes: expectedOutcomes(choice, shown.cards, currentPlayerID, shown.round),
			});
			onSubmitted(outcome);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not submit your choice.';
			// A 409 means the table moved: the tile was claimed, the round turned over, or a card
			// changed. Everything typed stays. The page reloads, and the sheet shows the table as it
			// is now, so its rows (and the next claim's expected outcomes) say what is true.
			if (e instanceof ApiError && e.status === 409) {
				await onStale?.();
				await tick();
				shown = snapshot();
				reconcileNotes();
				void loadSuggestions();
			}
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
				{#if isPlainRow(step)}
					{@const slot = cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key)}
					{@const preview = slot ? stealPreview(slot.suit, slot.value, shown.cards, assets, players) : null}
					{@const holder = slot ? takeHolder(slot) : null}
					<!-- A take is a finished step from the start (ruled 2026-12-01), so it wears
					     the done tick: the same marker a done disclosure step shows, drawn by
					     `.step.done .step-marker`. It is a plain row, not a disclosure, so it
					     has no caret and no aria-expanded. -->
					<section class="step take done">
						<span class="step-marker">✓</span>
						{#if slot}
							<span class="track-code">{step.outcome === 'any' ? ANY_CODE : trackCode(slot.suit)}</span>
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
								     taken: the line says why. The ANY stays in the code column on the left, where
								     ranks are shown, and is never held like a thing (owner, 2026-12-10; house
								     rule, DECISIONS "Simultaneous Prologue rounds"). -->
								{#if preview && preview.ownerID === currentPlayerID}
									{#if preview.assetName}
										You already hold <AssetName name={preview.assetName} />.
									{:else}
										You already hold this card.
									{/if}
								{:else if preview}
									<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />’s
									{#if preview.assetName}<AssetName name={preview.assetName} />{:else}card{/if}
									is new this round.
								{:else}
									This card is new this round.
								{/if}
							{:else if preview?.assetName}
								<!-- No "from {preview.ownerName}": the title now names the
								     holder, so the summary is free to be only the
								     transaction (Round 3, decision 7). A take reaches this row only when its
								     asset has no room for the taker's note. -->
								— you take <AssetName name={preview.assetName} />. It already holds four marginalia, so you add none.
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
					{@const isOpen = openStepKey === step.key}
					{@const nextStep = nextIncompleteAfter(step.key)}
					{@const cardSlot =
						step.kind === 'card' ? cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key) : null}
					{@const takeOf = cardSlot && step.outcome === 'take' ? (shown.taken[cardKey(cardSlot)] ?? null) : null}
					{@const takeHolderOf = cardSlot && step.outcome === 'take' ? takeHolder(cardSlot) : null}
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
							{:else if step.kind === 'card' && cardSlot && step.outcome === 'take'}
								<!-- The question is filled in for this pair. No suggestions and no reroll: no
								     prewritten line can answer why this tile takes that asset, and the owner wants
								     the players' own ideas (DECISIONS, "Simultaneous Prologue rounds"). -->
								<label class="field">
									<span class="note-prompt">
										Why does {#if qTile.frame}{qTile.frame}{' '}{/if}<span class="note-tile">{qTile.tile}</span> let you
										take
										{#if takeOf}<AssetName name={takeOf.name} />{:else}it{/if}
										{#if takeHolderOf}from <PlayerName player={takeHolderOf} label />{/if}?
									</span>
									<textarea rows="2" bind:value={cardSlot.note} disabled={submitting} maxlength={TEXT_LIMITS.MARGINALIA}
									></textarea>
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
	.note-prompt {
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.4;
	}
	/* The tile's part of the question, in the gold the sheet's own title uses, so its capitals read
	   as a name. Roman and in the sentence's size: the taken asset beside it is italic. */
	.note-tile {
		color: var(--color-text-gold);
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
