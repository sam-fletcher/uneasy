<!--
	AssetCardSelectable.svelte

	The one asset card, drawn the same everywhere an asset appears (pickers, scene
	setup and details, the dice roll, the retinue). Variants:

	- Display-only (default): glyph + name, expand to read marginalia.
	- Selectable: a checkbox in the header toggles the card's selected state.
	  Use the `selected`/`onToggle` props (multi-select) or pair `selected` with
	  a parent that clears other cards before flipping (single-select).
	- Marginalia-pick (`marginaliaSelectable`): the open card is a list of notes
	  to pick one from (break a note, the retinue's swap).
	- Yours to edit (the retinue): `sectioned`, plus the snippets and `onEditNote`
	  below, drawn by RetinueView.

	A card is a game piece: the warm piece border, the piece corner and the
	raised surface. SELECTED is the 2px bright gold border with no fill, and a
	tick in the checkbox (ToneMark's success tick, the same one a success notice
	uses, painted gold by the card). The box itself is the house checkbox's:
	shared/checkbox.css draws it, here and in <Checkbox>, so the two can't drift.
	Gold alone says "you picked this"; the owner's colour is kept for saying whose
	the card is. That shows as the owner's shape beside the name, derived from
	`ownerColor` (so callers need not change); the card's own left edge no
	longer wears the colour.

	THE SHUT ROW is one row: the owner's shape, the type glyph, the name (it
	wraps, never cut off), then at the right the filled star (main character), the
	orange die (leveraged), the eyes, the marginalia mark with the count of intact
	notes, and the caret. The type is the glyph alone, never a word. "Leveraged" is
	the die alone, labelled for screen readers: a recorded departure (owner, round
	17, 2026-12-01) from "status reads as words", because the die is the game's own
	leverage mark. "Destroyed" stays a word under the name: it has no mark. The
	count and caret go red when one break could destroy the asset, and only on the
	screen player's own card (`viewerID` is the owner; `atRiskMark` turns it off).
	In the dice roll's leverage mode the locked chip says "leveraged" in the left
	slot, so the die is dropped from the right-hand cluster there.

	THE BLUE "NEW" DOT (owner, 2026-12-05; #lib/assets/assetNews), opt-in and passed by
	the retinue only: a card in a picker (scene setup, a roll, a plan's pick) never
	wears it, since pickers are for choosing and dots there would light Play up
	constantly. On the shut row it sits on the mark that changed, as a small corner
	dot (`newMarks`): the type glyph for an asset new to the retinue, the open eye
	for a secret newly the viewer's to read, the note count for a note added or
	torn. In the open card each new note line wears the inline dot at its END, at
	the right of its first line (`newNoteIDs`), as every inline new dot does.

	THE OPEN CARD in the pickers is the marginalia list. In the retinue the same
	card is handed snippets (`lead`, `noteEditor`, `afterNotes`, `secrets`, `foot`,
	`nameEditor`) so a player's own asset can be edited in place, with its notes,
	secrets and foot row drawn by one frame; `onEditNote` makes each live note a
	line you tap to edit it.

	The component is intentionally small: it doesn't mutate the asset or
	tear marginalia. The one exception is leverage during a dice roll — pass
	`leverageMode` to surface a die toggle beside the header button, in its left
	column (used by DiceRollPanel's draft-then-submit flow). The die toggle is a
	button of its own, named by its asset, and a chip, so it has the chip's three looks:
	  - outlined        → not selected; tap to add it to your draft
	  - gold-bordered   → drafted (leverageDrafted) or already committed
	    (asset.is_leveraged); committed dice are locked
	The parent owns draft state and the actual commit (on Ready).
-->
<script lang="ts">
	import './shared/checkbox.css';
	import './shared/chip.css';
	import './shared/statusText.css';
	import './shared/subHeading.css';
	import './shared/cardLines.css';
	import { untrack, type Snippet } from 'svelte';
	import type { Asset, Marginalium } from '#lib/api/index.js';
	import type { CardMarks } from '#lib/assets/assetNews.js';
	import InControl from '#lib/components/shared/InControl.svelte';
	import NewDot from './shared/NewDot.svelte';
	import { isBlankAsset, isNeedlesslyAtRisk } from '#lib/assets/assetRisk.js';
	import { seatForColor } from '#lib/players/playerColor.js';
	import { hiddenCount } from '#lib/assets/secretCounts.js';
	import { MAX_MARGINALIA } from '#lib/prologue/marginaliaCap.js';
	import HelpMark from './HelpMark.svelte';
	import { useSuccession } from '#lib/assets/successionContext.js';
	import AssetTypeIcon from './AssetTypeIcon.svelte';
	import CrownGlyph from './CrownGlyph.svelte';
	import LogMark from './LogMark.svelte';
	import DieMark from './shared/DieMark.svelte';
	import EyeMark from './shared/EyeMark.svelte';
	import PlayerShape from './shared/PlayerShape.svelte';
	import RowMark from './shared/RowMark.svelte';
	import StarMark from './shared/StarMark.svelte';
	import ToneMark from './shared/ToneMark.svelte';

	interface Props {
		asset: Asset;
		/** Hex color to use for the owner's dot and the selected border. */
		ownerColor: string;
		/**
		 * Draw the owner's shape before the name. Off in the retinue, where every
		 * card has the same owner and the shape sits once beside the sheet's title.
		 */
		showOwner?: boolean;
		/** Subtitle to render under the name (e.g. "Owned by Alice"). Optional. */
		ownerLabel?: string;
		/**
		 * The same line, as markup, for a subtitle that names a player ("Owned by
		 * <PlayerName>"): a component can't go inside a string. Takes the place of
		 * `ownerLabel` when both are given. The name keeps its colour even on a card
		 * that can't be picked: this is faint secondary text, and the style guide's
		 * "Inline text" table lets a name in faint text keep its colour.
		 */
		ownerNote?: Snippet;
		/** When false, the card has no checkmark or selected state. */
		selectable?: boolean;
		selected?: boolean;
		/**
		 * With `selected`: the pick belongs to someone other than the viewer (a
		 * watcher's copy of the focus player's choice). It draws the grey THEIRS
		 * look, never the gold one, and carries no `selected` class.
		 */
		theirs?: boolean;
		onToggle?: (asset: Asset) => void;
		/**
		 * Marginalia-pick mode. Mutually exclusive with `selectable`. The
		 * header checkbox is hidden; the card auto-expands; each intact
		 * marginalia line gets its own checkbox tap target. Torn lines
		 * remain non-interactive. Asset identity is implicit — callers
		 * derive it from the marginalia ID.
		 *
		 * A *blank* asset (no marginalia at all) renders a single
		 * "destroy it outright" row instead, toggling with the sentinel id 0
		 * — there is nothing to tear, so the break takes the whole asset
		 * (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md, D3). Callers must read
		 * the asset from the second argument, not from the id, in that case.
		 */
		marginaliaSelectable?: boolean;
		selectedMarginaliaID?: number | null;
		/**
		 * Which asset the current marginalia pick belongs to. Only needed in
		 * marginalia-pick mode, and only to disambiguate the blank-asset
		 * sentinel (id 0) between two blank cards in the same list — real
		 * marginalia ids are already unique.
		 */
		selectedAssetID?: number | null;
		onMarginaliaToggle?: (marginaliaID: number, asset: Asset) => void;
		/** Disable interaction (e.g. peer already claimed by someone else). */
		disabled?: boolean;
		/** Render expanded by default. */
		defaultExpanded?: boolean;
		/**
		 * Number of secrets on this asset whose content the viewer can read.
		 * The total (existence) comes from `asset.secret_count`; the difference
		 * is shown as a struck-eye "hidden from you" count. Both are passive
		 * indicators after the name. Visibility is author/grant-based, not
		 * owner-based: a secret you authored on any asset (including a foreign
		 * secret planted on your own asset that you can't read) resolves
		 * correctly as long as you pass the real per-viewer count from the
		 * secret-counts seam. Leaving this undefined hides the indicators
		 * entirely — only do that when you have no known-count source; passing
		 * a fake 0 would force every existing secret to read as hidden.
		 */
		knownSecretCount?: number;
		/**
		 * Leverage draft toggle (DiceRollPanel). When true, a die appears in
		 * the header's left slot. `leverageDrafted` fills it as a pending pick;
		 * an already-committed asset (asset.is_leveraged) shows it filled and
		 * locked. `leverageDisabled` (e.g. you're readied) blocks toggling.
		 */
		leverageMode?: boolean;
		leverageDrafted?: boolean;
		leverageDisabled?: boolean;
		onToggleLeverage?: (asset: Asset) => void;
		/**
		 * Open or shut, for a caller that needs to open a card itself (the retinue
		 * opens the main character's card for the swap). Bind it, or leave it:
		 * unbound, the card keeps its own state, starting at `defaultExpanded`.
		 */
		open?: boolean;
		/**
		 * The screen's player: the one whose screen this card is drawn on (a watcher's
		 * copy passes the copied player). The red warning shows only on the card whose
		 * owner is this player, because only its owner can add a note and so act on it.
		 * Absent or null, no card is red: that is the safe answer when the screen player is
		 * unknown. The direct callers pass it. CardPicker passes the plan root's screen
		 * player, and null when it is drawn outside a plan root with no viewerID of its own.
		 */
		viewerID?: number | null;
		/**
		 * Red count and caret when one break could destroy the asset. On by
		 * default, but it draws only on the viewer's own cards (`viewerID`): a red
		 * warning on someone else's card is one the viewer can't act on.
		 */
		atRiskMark?: boolean;
		/**
		 * Keep the card open while it holds a live field (a note being edited or
		 * added, a secret being written). Shutting it would hide the field and
		 * anything it says, such as the "torn while you were editing" notice.
		 */
		holdOpen?: boolean;
		/** Draw MARGINALIA / SECRETS sub-headings in the open card (the retinue). */
		sectioned?: boolean;
		/**
		 * In marginalia-pick mode, keep a blank 24px slot where the checkbox sits in
		 * the selectable variant, so a list that mixes the two lines up. The
		 * retinue's swap turns it off: its card must read like the shut one.
		 */
		actSlot?: boolean;
		/**
		 * Makes each live note a line you tap to edit it (your own retinue). The
		 * line whose id is `editingNoteID` is drawn as `noteEditor` instead.
		 */
		onEditNote?: (m: Marginalium) => void;
		editingNoteID?: number | null;
		noteEditor?: Snippet<[Marginalium]>;
		/** Lines after the notes ("+ Add a marginalia", or the field that adds one). */
		afterNotes?: Snippet;
		/** What stands above the notes (the swap's instructions, a rename's buttons). */
		lead?: Snippet;
		/** The SECRETS section. */
		secrets?: Snippet;
		/** The foot row: what you can do to the whole asset. */
		foot?: Snippet;
		/**
		 * While present, the name is this field (renaming), across the row, and the
		 * card is held open with its counters gone.
		 */
		nameEditor?: Snippet;
		/**
		 * The marks on the shut row that wear the blue "new" dot (#lib/assets/assetNews
		 * cardMarks). The retinue only: leave it off in every picker.
		 */
		newMarks?: CardMarks | null;
		/** The note lines that wear the dot at their end, on this opening only. */
		newNoteIDs?: ReadonlySet<number>;
	}

	let {
		asset,
		ownerColor,
		showOwner = true,
		ownerLabel,
		ownerNote,
		selectable = false,
		selected = false,
		theirs = false,
		onToggle,
		marginaliaSelectable = false,
		selectedMarginaliaID = null,
		selectedAssetID = null,
		onMarginaliaToggle,
		disabled = false,
		defaultExpanded = false,
		knownSecretCount,
		leverageMode = false,
		leverageDrafted = false,
		leverageDisabled = false,
		onToggleLeverage,
		open = $bindable(untrack(() => defaultExpanded)),
		viewerID = null,
		atRiskMark = true,
		holdOpen = false,
		sectioned = false,
		actSlot = true,
		onEditNote,
		editingNoteID = null,
		noteEditor,
		afterNotes,
		lead,
		secrets,
		foot,
		nameEditor,
		newMarks = null,
		newNoteIDs,
	}: Props = $props();

	// Committed dice are locked; drafted/committed both render filled.
	const leverageCommitted = $derived(asset.is_leveraged);
	const leverageFilled = $derived(leverageCommitted || leverageDrafted);
	const leverageLocked = $derived(leverageCommitted || leverageDisabled);
	// The die toggle's slot: a leverage card with no pick box (and no marginalia pick) in its place.
	const leverageSlot = $derived(leverageMode && !selectable && !(marginaliaSelectable && actSlot));
	function handleLeverage() {
		if (leverageLocked) return;
		onToggleLeverage?.(asset);
	}

	// Secret indicators: open eye = secrets you can read, struck eye = secrets
	// that exist but are hidden from you (total − known). Only shown when the
	// caller supplies the viewer's known count (see prop doc); each eye then
	// renders only if its own count is non-zero. Clamp so a stale known count
	// can't push hidden negative.
	const showSecrets = $derived(knownSecretCount !== undefined);
	const knownSecrets = $derived(Math.max(0, knownSecretCount ?? 0));
	const hiddenSecrets = $derived(hiddenCount(asset, knownSecrets));

	// `open` starts at `defaultExpanded` and is a one-shot hint after that: once
	// the user toggles the card we want their state to stick even if the parent
	// passes a new default. A parent that binds `open` can open or shut the card.
	// In marginalia-pick mode the card is always open (the list IS the picker),
	// and while renaming (or holding a field, `holdOpen`) it is held open.
	const renaming = $derived(nameEditor != null);
	const expanded = $derived(marginaliaSelectable || renaming || holdOpen ? true : open);

	function toggleExpand() {
		// Marginalia-pick mode keeps the card open; header is non-collapsing.
		if (marginaliaSelectable) return;
		open = !open;
	}

	function handleSelect() {
		if (disabled) return;
		onToggle?.(asset);
	}

	function handleMarginaliaSelect(marginaliaID: number) {
		if (disabled) return;
		onMarginaliaToggle?.(marginaliaID, asset);
	}

	const liveMarginalia = $derived(asset.marginalia.filter((m) => !m.is_torn));
	const dead = $derived(asset.is_destroyed);

	// A blank asset has no marginalia line to pick, so in pick mode it offers a
	// single whole-asset row instead: breaking it destroys it outright. Sentinel
	// id 0, disambiguated by selectedAssetID (see the prop doc).
	const blank = $derived(isBlankAsset(asset));
	const blankPickable = $derived(marginaliaSelectable && blank);
	const blankPicked = $derived(blankPickable && selectedMarginaliaID === 0 && selectedAssetID === asset.id);
	// A marginalia pick on this card that someone else made (a watcher's view of
	// the actor's break). It draws THEIRS: the card's frame in grey, its tick in
	// grey, no line in gold.
	const marginaliaTheirs = $derived(
		theirs &&
			marginaliaSelectable &&
			(blankPicked || (selectedMarginaliaID != null && liveMarginalia.some((m) => m.id === selectedMarginaliaID))),
	);

	// One tear from destruction but a slot is still fillable — tint the count
	// and caret red so the fragility reads at a glance. See isNeedlesslyAtRisk.
	// Only on the screen player's own card: a warning about someone else's asset is
	// one the viewer can't act on (they can't add a note to it).
	const atRisk = $derived(atRiskMark && viewerID != null && asset.owner_id === viewerID && isNeedlesslyAtRisk(asset));

	// The owner's shape. Null for a colour that isn't one of the five seat
	// colours, in which case no mark is drawn rather than a wrong one.
	const ownerSeat = $derived(showOwner ? seatForColor(ownerColor) : null);

	// Line-of-succession crown lookup (ADR-007). Undefined when no provider is
	// mounted (isolated stories/tests) → no crowns render.
	const succession = useSuccession();
</script>

<!-- The owner's shape and the type glyph, in front of the name. The shape says
     whose it is (decoration to a screen reader: the name or the "Owned by" line
     is nearby); the glyph says what it is, and is labelled, since no word does. -->
<!-- A new line's dot, at its end: the right of its FIRST line, however the words
     wrap. It is the last item in the line's own row, which is as tall as the
     words, so sitting at that row's top puts it on the first line. -->
{#snippet lineNew(m: Marginalium)}
	<span class="line-new"><NewDot label={m.is_torn ? 'newly torn' : 'new note'} /></span>
{/snippet}

{#snippet leadMarks()}
	{#if ownerSeat != null}
		<span class="lead-mark"><PlayerShape seat={ownerSeat} color={ownerColor} /></span>
	{/if}
	<span class="lead-mark type-glyph">
		<AssetTypeIcon type={asset.asset_type} />
		{#if newMarks?.type}<NewDot corner small label="new to this retinue" />{/if}
	</span>
{/snippet}

<div
	class="card"
	class:selectable
	class:selected={selectable && selected && !theirs}
	class:theirs={(selectable && selected && theirs) || marginaliaTheirs}
	class:marginalia-selectable={marginaliaSelectable}
	class:has-leverage={leverageMode && !selectable && !marginaliaSelectable}
	class:destroyed={dead}
	class:disabled
>
	{#if nameEditor}
		<!-- Renaming: the name becomes a field across the row. No button, no
		     counters: the row is the field, and Cancel / Save sit under it. -->
		<div class="header editing">
			<span class="name-block">
				<span class="name">
					{@render leadMarks()}
					{@render nameEditor()}
				</span>
			</span>
		</div>
	{:else}
		<div class="header-row">
			<button type="button" class="header" onclick={toggleExpand} aria-expanded={expanded}>
				{#if selectable || (marginaliaSelectable && actSlot)}
					<!-- The box's column. A selectable card's box is drawn over it, as the button's
					     sibling; in marginalia-pick mode each line has its own, and this only keeps the
					     name in line with the selectable variant. -->
					<span class="select-tap-placeholder" aria-hidden="true"></span>
				{:else if leverageSlot}
					<!-- The die toggle's column. The toggle is the button's sibling, laid over this (see
					     .header-row), and named by its asset. This is a hidden copy of the chip, so the
					     column is as wide as the chip, and the name lines up with the other cards'. -->
					<span class="lev-tap-placeholder chip" aria-hidden="true">+<DieMark size={18} /></span>
				{/if}

				<span class="name-block">
					<span class="name">
						<InControl>{@render leadMarks()}</InControl>
						<span class="name-text">{asset.name}</span>
					</span>
					{#if ownerLabel || ownerNote || dead}
						<span class="sub">
							{#if ownerNote}
								<span class="owner-label"><InControl>{@render ownerNote()}</InControl></span>
							{:else if ownerLabel}
								<span class="owner-label">{ownerLabel}</span>
							{/if}
							{#if dead}
								<!-- No mark for it, so it stays a word. -->
								<span class="status-word danger">Destroyed</span>
							{/if}
						</span>
					{/if}
				</span>

				<!-- Status marks in one right-aligned cluster: the filled star, the
			     orange die, the eyes, the note mark with its count, the caret. -->
				<span class="meta">
					{#if asset.is_main_character}
						<span class="main-badge" title="Main character"><StarMark size={14} label="Main character" /></span>
					{/if}
					{#if asset.is_leveraged && !dead && !leverageMode}
						<!-- Leveraged: the die alone, orange. A word would say it twice and
					     cost a row; the label says it for a screen reader. In leverage
					     mode (the dice roll) the locked chip in the left slot already says
					     it, so the die is dropped there rather than said twice. -->
						<span class="lev-die" role="img" aria-label="Leveraged" title="Leveraged: spent for a roll until refreshed">
							<DieMark size={16} />
						</span>
					{/if}
					{#if showSecrets && knownSecrets > 0}
						<!-- Open eye: secrets whose content you can read. -->
						<span
							class="sec-badge known"
							title={`${knownSecrets} secret${knownSecrets === 1 ? '' : 's'} you can read`}
							aria-label={`${knownSecrets} secrets you can read`}
						>
							<EyeMark /><span class="sec-num">{knownSecrets}</span>
							{#if newMarks?.secrets}<NewDot corner small label="a secret newly yours to read" />{/if}
						</span>
					{/if}
					{#if showSecrets && hiddenSecrets > 0}
						<!-- Struck eye: secrets that exist but are hidden from you. -->
						<span
							class="sec-badge hidden"
							title={`${hiddenSecrets} secret${hiddenSecrets === 1 ? '' : 's'} hidden from you`}
							aria-label={`${hiddenSecrets} secrets hidden from you`}
						>
							<EyeMark struck /><span class="sec-num">{hiddenSecrets}</span>
						</span>
					{/if}
					<!-- The note mark and the count of INTACT notes: torn ones show in the
				     open list. -->
					<span
						class="count"
						class:at-risk={atRisk}
						title={atRisk
							? 'Too few notes — one break could destroy this asset'
							: `${liveMarginalia.length} intact ${liveMarginalia.length === 1 ? 'note' : 'notes'}`}
					>
						<span class="note-mark"><LogMark family="marginalia" /></span>{liveMarginalia.length}
						{#if newMarks?.notes}<NewDot corner small label="a note added or torn" />{/if}
					</span>
					{#if !marginaliaSelectable}
						<!-- A caret: tapping the header expands the card in place. -->
						<span class="caret-slot" class:at-risk={atRisk}><RowMark kind="caret" open={expanded} /></span>
					{/if}
				</span>
			</button>
			{#if selectable}
				<!-- Beside the header button, never inside it (a button's children are not reliably
				     offered to a screen reader), and named by its card. -->
				<span
					class="select-tap check-box"
					class:theirs={selected && theirs}
					role="checkbox"
					aria-label={asset.name}
					tabindex={disabled ? -1 : 0}
					aria-checked={selected}
					aria-disabled={disabled}
					onclick={(e) => {
						e.stopPropagation();
						handleSelect();
					}}
					onkeydown={(e) => {
						if (e.key === ' ' || e.key === 'Enter') {
							e.preventDefault();
							handleSelect();
						}
					}}
				>
					{#if selected}<ToneMark tone="success" />{/if}
				</span>
			{:else if leverageSlot}
				<!-- The die toggle is a button of its own, beside the header button and never inside it
				     (a button's children are not reliably offered to a screen reader). Its name says its
				     asset. Picked is the bright gold border; locked is the chip's own disabled look, and it
				     can't be tapped or reached with Tab. Space and Enter are the button's own click: once. -->
				<button
					type="button"
					class="lev-tap chip"
					class:selected={leverageFilled}
					tabindex={leverageLocked ? -1 : 0}
					aria-pressed={leverageFilled}
					aria-disabled={leverageLocked}
					aria-label="Leverage {asset.name} for +1 die"
					title={leverageCommitted
						? 'Committed to this roll'
						: leverageDisabled
							? 'Tap Ready ✓ to add dice'
							: leverageDrafted
								? 'Selected — commits when you press Ready'
								: 'Select to leverage (+1 die)'}
					onclick={(e) => {
						e.stopPropagation();
						handleLeverage();
					}}
				>
					+<DieMark size={18} />
				</button>
			{/if}
		</div>
	{/if}

	{#if expanded}
		<div class="body">
			{#if lead}{@render lead()}{/if}
			{#if sectioned}
				<!-- The count, as the retinue's "0/4 leveraged assets": torn notes still fill their slots.
				     The "?" is on any retinue's open card, yours or another player's. 56×24: the heading
				     sits in 25px between the card's header and its first note, so its box fills that and no
				     more, and the row does not grow (the board's 56×36 would cover both). SECRETS below has
				     neither. -->
				<div class="sub-heading-row">
					<h3 class="sub-heading">
						Marginalia <span class="sub-count">{asset.marginalia.length}/{MAX_MARGINALIA}</span>
					</h3>
					<HelpMark tab="assets" topic="assets" width={56} height={24} />
				</div>
			{/if}
			{#if blankPickable}
				<!-- Nothing to tear: the pick is the asset itself. Same checkbox
				     affordance as a marginalia line so the row reads as one of them. -->
				<ul class="card-lines marginalia">
					<li class="card-line" class:picked={blankPicked && !theirs}>
						<span
							class="select-tap check-box m-tap"
							class:theirs={blankPicked && theirs}
							role="checkbox"
							aria-label={asset.name}
							tabindex={disabled ? -1 : 0}
							aria-checked={blankPicked}
							aria-disabled={disabled}
							onclick={(e) => {
								e.stopPropagation();
								handleMarginaliaSelect(0);
							}}
							onkeydown={(e) => {
								if (e.key === ' ' || e.key === 'Enter') {
									e.preventDefault();
									handleMarginaliaSelect(0);
								}
							}}
						>
							{#if blankPicked}<ToneMark tone="success" />{/if}
						</span>
						<span class="m-line">
							<span class="m-text destroys">No marginalia — breaking destroys this asset.</span>
						</span>
					</li>
				</ul>
			{:else if asset.marginalia.length === 0 && !afterNotes}
				<p class="empty-note">No marginalia recorded.</p>
			{:else}
				<ul class="card-lines marginalia">
					{#each asset.marginalia as m (m.id)}
						{const isPickable = $derived(marginaliaSelectable && !m.is_torn)}
						{const isPicked = $derived(isPickable && selectedMarginaliaID === m.id)}
						{#if noteEditor && editingNoteID === m.id}
							{#if m.is_torn}
								<!-- Torn while it was being edited: the struck line stays above the
								     field, so it is clear which note the field's notice is about. -->
								<li class="card-line torn">
									<span class="torn-mark" role="img" aria-label="torn"><LogMark family="tear" /></span>
									<span class="m-line"><span class="m-text">{m.text}</span></span>
								</li>
							{/if}
							<li class="card-line editing">{@render noteEditor(m)}</li>
						{:else}
							<li class="card-line" class:torn={m.is_torn} class:picked={isPicked && !theirs}>
								{#if m.is_torn}
									<!-- The house tear, in red: a torn note is a loss. The line
									     through the words says it too, without colour. -->
									<span class="torn-mark" role="img" aria-label="torn"><LogMark family="tear" /></span>
								{:else if marginaliaSelectable}
									<span
										class="select-tap check-box m-tap"
										class:theirs={isPicked && theirs}
										role="checkbox"
										aria-label="{asset.name}: {m.text}"
										tabindex={disabled ? -1 : 0}
										aria-checked={isPicked}
										aria-disabled={disabled}
										onclick={(e) => {
											e.stopPropagation();
											handleMarginaliaSelect(m.id);
										}}
										onkeydown={(e) => {
											if (e.key === ' ' || e.key === 'Enter') {
												e.preventDefault();
												handleMarginaliaSelect(m.id);
											}
										}}
									>
										{#if isPicked}<ToneMark tone="success" />{/if}
									</span>
								{/if}
								{#if onEditNote && !m.is_torn}
									<!-- Your own note: the whole line is the button, and it
									     has no edit mark (a filled note never had one). -->
									<button
										type="button"
										class="card-line-btn"
										onclick={() => onEditNote(m)}
										aria-label={`Edit marginalia ${m.position}`}
									>
										<span class="m-text">{m.text}</span>
										{#if m.title}
											{const crown = $derived(succession?.crown(m.id))}
											{#if crown}<CrownGlyph mark={crown} size={14} />{/if}
										{/if}
										{#if newNoteIDs?.has(m.id)}<InControl>{@render lineNew(m)}</InControl>{/if}
									</button>
								{:else}
									<!-- Text + crown share a centred line so the glyph sits on the
									     text's vertical middle. -->
									<span class="m-line">
										<span class="m-text">{m.text}</span>
										{#if m.title}
											{const crown = $derived(succession?.crown(m.id))}
											{#if crown}
												<CrownGlyph mark={crown} size={14} />
											{/if}
										{/if}
										{#if newNoteIDs?.has(m.id)}{@render lineNew(m)}{/if}
									</span>
								{/if}
							</li>
						{/if}
					{/each}
					{#if afterNotes}{@render afterNotes()}{/if}
				</ul>
			{/if}
			{#if secrets}{@render secrets()}{/if}
			{#if foot}{@render foot()}{/if}
		</div>
	{/if}
</div>

<style>
	/* A card is a game piece: warm border, piece corner, raised surface. */
	.card {
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
		background: var(--color-surface);
		overflow: hidden;
	}

	/* A card that can't be picked (a peer already claimed, say) drops to the
	   neutral hairline and faint text. It is not faded with opacity, which would
	   take the words under the contrast floor. */
	.card.disabled {
		border-color: var(--color-border);
	}
	.card.disabled .name,
	.card.disabled .owner-label,
	.card.disabled .count,
	.card.disabled .meta {
		color: var(--color-text-faint);
	}

	/* A destroyed asset (the retinue's tombstone): faint words, "Destroyed" in
	   red under the name. The border stays the piece's: it is still a card. */
	.card.destroyed .name,
	.card.destroyed .count,
	.card.destroyed .m-text {
		color: var(--color-text-faint);
	}

	/* SELECTED: the 2px bright gold border with no fill. The second pixel is an
	   inset shadow so selecting never moves the card or its neighbours. It stays
	   gold when the card is also disabled: it still shows which one was picked.
	   (In marginalia-pick mode the card is the one that holds the picked line.) */
	.card.selected,
	.card.marginalia-selectable:has(.marginalia li.picked) {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}

	/* THEIRS: someone else's pick (a watcher's view). The same 2px frame and
	   tick as SELECTED, in the secondary text colour, never gold: gold means
	   YOU. Its box is grey too, so the tick is the same colour as the frame. It
	   comes after .card.disabled, which a watcher's card always is. */
	.card.theirs {
		border-color: var(--color-theirs);
		box-shadow: inset 0 0 0 1px var(--color-theirs);
	}

	/* The shut row. Columns: the optional "act" slot (checkbox, die toggle), the
	   name block (1fr), the status cluster. The name wraps, never cut off, so the
	   row grows to the name's height with the cluster centred beside it. */
	.header {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: var(--space-2) var(--space-3);
		background: none;
		border: none;
		text-align: left;
		color: inherit;
		font: inherit;
		cursor: pointer;
		min-height: var(--size-tap);
	}
	.header:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	/* The row the header button and the card's box or die toggle share: the box or the toggle
	   is laid over the button's first column, so they look like one row and neither holds the other. */
	.header-row {
		position: relative;
	}
	/* Renaming: a row, not a button. */
	.header.editing {
		display: block;
		cursor: default;
	}

	/* select/marginalia/leverage modes all add one left "act" slot, giving 3
	   children — the base .header layout above already fits that. Plain
	   display-only cards drop the slot, so they get the narrower 2-column
	   override below. */

	/* Header click is a no-op in marginalia-pick mode (the card stays open)
	   so don't suggest a pointer affordance there. */
	.card.marginalia-selectable .header {
		cursor: default;
	}
	.card:not(.selectable):not(.has-leverage) .header:not(.editing):not(:has(.select-tap-placeholder)) {
		grid-template-columns: 1fr auto;
	}

	.select-tap-placeholder {
		width: 24px;
		height: 24px;
		flex-shrink: 0;
	}

	/* Pick mode: every live row is a 44px tap target (docs/STYLE_GUIDE.md). The
	   24px box stays the visible affordance; its ::after is stretched over the
	   whole row (the li is the positioned ancestor — .m-tap deliberately isn't),
	   so tapping the text picks it too, and neighbouring rows never overlap
	   because each is a full 44px tall. */
	.card.marginalia-selectable .marginalia li:not(.torn) {
		min-height: var(--size-tap);
		position: relative;
	}
	.card.marginalia-selectable .m-tap::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	/* A picked line is bright gold, the one place a pick reaches the text. */
	.marginalia li.picked,
	.marginalia li.picked .m-text {
		color: var(--color-you);
	}

	/* The checkbox's look (size, fill, border, corner, ticked, locked, focus) is
	   shared/checkbox.css's .check-box, the same 24px box <Checkbox> draws, in a
	   marginalia row as in the header. .m-tap sets nothing of its own: it only
	   names the box that the row's tap area (above) stretches from. */

	/* The header's checkbox sits over the placeholder in the button's first column
	   (same inset as the button's padding, centred on its height as the grid centres
	   the rest), with an invisible tap target that extends the 24px box out to ~44px.
	   Scoped to .header-row: the per-line marginalia checkboxes (.m-tap) stretch over
	   their whole 44px row instead (see above). */
	.header-row > .select-tap {
		position: absolute;
		inset-block: 0;
		left: var(--space-3);
		margin-block: auto;
	}
	.header-row > .select-tap::after {
		content: '';
		position: absolute;
		inset: -10px;
	}

	.name-block {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: var(--space-1);
	}

	/* The owner's shape, the type glyph, then the name. The glyphs sit on the
	   first line's middle, so a name that wraps hangs under its own first word. */
	.name {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		min-width: 0;
		font-size: var(--text-body);
		line-height: 1.3;
		color: var(--color-text);
	}
	.lead-mark {
		display: inline-flex;
		align-items: center;
		flex: none;
		height: 1.3em;
	}
	.type-glyph {
		color: var(--color-text-secondary);
	}

	/* The blue "new" dot on a mark (newMarks): a small corner dot ringed in the
	   card's own surface, so it reads as pinned to the mark. The marks it can sit
	   on hold it in place. */
	.card {
		--corner-ring: var(--color-surface);
	}
	.type-glyph,
	.sec-badge.known,
	.count {
		position: relative;
	}

	/* A new line's dot (lineNew): pushed to the line's right end, on its first
	   line. The box is one line of the words tall, and the dot sits in its middle. */
	.line-new {
		display: inline-flex;
		align-items: center;
		align-self: flex-start;
		flex: none;
		height: 1.4em;
		margin-left: auto;
	}

	.name-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Under the name: who owns it, and "Destroyed". */
	.sub {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: var(--space-3);
		row-gap: 0;
	}
	.owner-label {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	.main-badge {
		display: inline-flex;
		color: var(--color-accent);
		flex-shrink: 0;
	}

	/* The die: orange, the game's own leverage mark. */
	.lev-die {
		display: inline-flex;
		color: var(--color-leveraged);
		flex-shrink: 0;
	}

	/* Secret indicators in the meta cluster: open eye (secrets you can read) and
	   struck eye (hidden from you), both in secondary text (the boards). Passive —
	   not tap targets here. */
	.sec-badge {
		display: inline-flex;
		align-items: center;
		gap: 0;
		flex-shrink: 0;
	}
	.sec-badge :global(.eye-mark) {
		vertical-align: -0.18em;
	}
	.sec-badge.known {
		color: var(--color-text-secondary);
	}
	.sec-badge.hidden {
		color: var(--color-text-secondary);
	}
	.sec-num {
		font-size: var(--text-label);
		font-weight: 600;
	}

	.meta {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-label);
		color: var(--color-text-secondary);
		flex-shrink: 0;
	}

	/* The note mark and the count of intact notes. Text colour at rest; only the
	   at-risk case goes red. */
	.count {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
	}
	.note-mark {
		display: inline-flex;
		width: 16px;
		height: 16px;
	}
	.note-mark :global(svg) {
		width: 100%;
		height: 100%;
	}

	.caret-slot {
		display: inline-flex;
	}

	/* Needlessly-at-risk: red count, mark and caret. Red is "something could be
	   lost"; the title on .count carries the meaning for non-colour users, and the
	   retinue says it in words. RowMark sets its own colour, so the override
	   reaches in with :global. */
	.count.at-risk {
		color: var(--color-danger);
		font-weight: 600;
	}
	.caret-slot.at-risk :global(.row-mark) {
		color: var(--color-danger);
	}

	/* Narrow columns (small phones; any record-phase column): claw back a few
	   px from the meta cluster's gaps so more of the name survives before it
	   wraps. Icon sizes are untouched — legibility of the glyphs is a hard
	   requirement. Container query, not viewport (docs/style/layout-widths.md
	   "Layout widths"). */
	@container column (max-width: 400px) {
		.meta {
			gap: var(--space-1);
		}
	}

	/* Leverage draft toggle: the house chip, drawn 36px tall inside a 44px invisible tap target
	   (::after) so it is comfortable to hit without inflating the header. Picked, locked and hover
	   come from chip.css; only the size is this card's. It is the header button's sibling, laid over
	   the button's first column as the box is (.header-row > .select-tap above). Its placeholder there
	   is a hidden copy of the chip, so the column is the chip's own width, and the name lines up. */
	.lev-tap.chip,
	.lev-tap-placeholder.chip {
		gap: var(--space-1);
		min-height: 36px;
		padding: 0 var(--space-2);
		line-height: 1;
	}
	/* The chip's 36px, its border inside that, centred on the row the header button makes. */
	.header-row > .lev-tap.chip {
		position: absolute;
		inset-block: 0;
		left: var(--space-3);
		margin-block: auto;
		height: 36px;
	}
	.lev-tap-placeholder {
		visibility: hidden;
	}
	/* Invisible tap target: extends the 36px chip out to ~44px on all sides. */
	.lev-tap::after {
		content: '';
		position: absolute;
		inset: -4px;
	}

	.body {
		padding: var(--space-1) var(--space-3) var(--space-3);
		border-top: 1px solid var(--color-border);
	}
	/* MARGINALIA's row: the heading and its "?", spaced as the bare heading is (8px above, 16px
	   when something comes first) with the 8px as margin, so the mark's slot is the heading's
	   own height and the box hangs out of the row. */
	.body > .sub-heading-row {
		display: flex;
		align-items: center;
		margin-top: var(--space-2);
	}
	.body > .sub-heading-row:not(:first-child) {
		margin-top: calc(var(--space-2) * 2);
	}
	/* The count: the secondary shade, as the retinue's "0/4 leveraged assets". */
	.sub-count {
		color: var(--color-text-secondary);
	}

	/* A torn note: faint words with a line through them. The red is the tear mark. */
	.card-line.torn {
		color: var(--color-text-faint);
		text-decoration: line-through;
	}

	/* Text + trailing crown on one centred line. align-items:center keeps the
	   glyph on the text's vertical middle even when the words wrap. */
	.m-line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		flex: 1;
	}
	.torn-mark {
		display: inline-flex;
		flex: none;
		width: 14px;
		height: 14px;
		align-self: center;
		color: var(--color-danger);
	}

	/* Blank-asset pick row: picking it destroys the asset, so the line reads in
	   the danger colour rather than as ordinary marginalia text. Upright: italic
	   means an asset and nothing else. */
	.m-text.destroys {
		color: var(--color-danger);
	}

	/* Named -note, not .empty: a bare state-class name collides with the
	   marginalia tile's .empty slot (see RetinueView's .empty-note). */
	.empty-note {
		font-size: var(--text-small);
		color: var(--color-text-faint);
		margin: var(--space-2) 0;
	}
</style>
