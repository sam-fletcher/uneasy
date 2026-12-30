// claimSheet.svelte.ts — the claim sheet's logic, with none of its markup.
//
// ClaimChoiceModal.svelte used to hold all of this. Component tests here can only render
// (svelte/server), so none of it could be driven: the retry after a stale claim, the notes that
// must outlive a re-snapshot and the double-tap guard were untested, and a lost-tap bug of this
// shape had already lived in a view. Now the component renders `ClaimSheet` and calls it.
//
// What the sheet shows is frozen. `shown` is a copy of the table taken when the sheet opens (and
// again after a refusal); everything the sheet says about a card, and the outcomes it sends with the
// claim, read the copy, never the live props. A live sheet reshuffled suggestions under the player,
// and a row that turned from a make into a slot with no asset while its name was being typed would skip a choice the
// player was making, so a change on the table is announced by the server's refusal (409) instead.
//
// The props reach this class through `inputs`, an object of getters the component builds, so each
// is read where it was read when the logic lived in the component, and a prop that nothing here
// read before (`cards`, `assets`, `round`) is still read only inside an untracked snapshot.
//
// Why a class and not a function: the sheet's state is read by the markup and written by it
// (`bind:name={sheet.assetText}`), which a class with `$state` fields does and a bag of closures
// does not.

import { untrack } from 'svelte';
import { readJson, readSaved, savedKey, writeSaved } from '#lib/savedText.svelte.js';
import type {
	Asset,
	AssetType,
	Player,
	PlayerCardRow,
	PrologueSheet,
	PrologueSheetType,
	PrologueTrack,
} from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import type { PrologueClaimOutcome } from './claimApply.js';
import { assetTypeLabel, expectedOutcomes, isLawTile, slotOutcome, takenAsset, type SlotOutcome } from './choosing.js';
import { deriveClaimSteps, toggleStep, type ClaimStep } from './claimSteps.js';
import { gainsPeer, writesPeerMarginalia } from './peerTrack.js';
import { LAW_WORDS, RUMOR_WORDS } from '#lib/record/lawsRumorsWords.js';

type Choice = PrologueSheet['choices'][number];

/** What the sheet reads from the page, as getters so every read is live. */
export interface ClaimSheetInputs {
	readonly gameID: string;
	readonly sheet: PrologueSheet;
	readonly choice: Choice;
	/** The live hands. Read only to take a snapshot, never to draw. */
	readonly cards: PlayerCardRow[];
	readonly assets: Asset[];
	readonly players: Player[];
	readonly currentPlayerID: number | null;
	/** The open round. Read only to take a snapshot. */
	readonly round: number;
	/** The player who has claimed this tile, or null while it is free. Read only after a refusal's refresh. */
	readonly tileClaimedBy: number | null;
}

/** What the sheet does to the outside world. Passed in so tests can stand in for the server. */
export interface ClaimSheetCalls {
	suggestions(gameID: string, suit: string): Promise<{ suggestions: string[] }>;
	choose(gameID: string, body: ClaimBody): Promise<PrologueClaimOutcome>;
	/** The page reloads the table; the promise settles once the new hands are in the props. */
	refresh(): Promise<void>;
	submitted(outcome: PrologueClaimOutcome): void;
}

export type ClaimBody = {
	sheet_type: PrologueSheetType;
	tile_id: string;
	asset_text: string;
	asset_marginalia: string[];
	marginalia_text?: string;
	law_or_rumor_text?: string;
	card_assets: { suit: string; value: string; text: string }[];
	take_notes: { suit: string; value: string; text: string }[];
	expected_outcomes: { suit: string; value: string; outcome: SlotOutcome }[];
	peer_tracks: { suit: string; value: string; track: PrologueTrack }[];
	peer_notes: { suit: string; value: string; text: string }[];
};

export type CardSlot = {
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
	/** The track the peer this slot gains serves on, once picked (a heart that makes or takes).
	 *  Kept if the slot stops gaining a peer, in case it does again; only a peer's is sent. */
	track: PrologueTrack | null;
	/** A made peer's marginalia, how it serves on `track`. Only a make's is sent. */
	peerNote: string;
};

/** The asset a card links to, as it stood when the sheet opened: its name for the note's question,
 *  its id for the note's owner, and whether it still has room for the note. */
export type Taken = { id: number; name: string; noteRoom: boolean };

/** The table as the sheet shows it: the hands of this tile's cards, the round, and what each card
 *  takes. */
export type Shown = { cards: PlayerCardRow[]; round: number; taken: Record<string, Taken | null> };

/** What the sheet saves on this device (lib/savedText): the typed words only, never a pick. */
type TypedClaim = {
	assetText: string;
	assetMarginalia: string;
	marginaliaText: string;
	lawOrRumorText: string;
	cards: Record<string, Pick<CardSlot, 'text' | 'note' | 'noteAssetID' | 'peerNote'>>;
};

/** A saved claim read back, or null unless every part is the shape saved today. */
function typedClaim(data: unknown): TypedClaim | null {
	const t = data as Partial<TypedClaim> | null;
	const words = [t?.assetText, t?.assetMarginalia, t?.marginaliaText, t?.lawOrRumorText];
	if (!t || !words.every((w) => typeof w === 'string') || typeof t.cards !== 'object' || !t.cards) return null;
	const cards: TypedClaim['cards'] = {};
	for (const [key, value] of Object.entries(t.cards)) {
		const card = value as Partial<TypedClaim['cards'][string]> | null;
		if (typeof card?.text !== 'string' || typeof card.note !== 'string' || typeof card.peerNote !== 'string')
			return null;
		const noteAssetID = typeof card.noteAssetID === 'number' ? card.noteAssetID : null;
		cards[key] = { text: card.text, note: card.note, peerNote: card.peerNote, noteAssetID };
	}
	const [assetText, assetMarginalia, marginaliaText, lawOrRumorText] = words as string[];
	return { assetText, assetMarginalia, marginaliaText, lawOrRumorText, cards };
}

/** Words that start with a vowel letter but a consonant sound, so they take "a" ("a useless law", "a
 *  unique rumor", "a utopian law", "a one-sided law"), and words that start with a silent h, which
 *  take "an" ("an honest rumor"). The article follows the sound. "un-" as a prefix is a vowel sound
 *  ("an unimportant law", "an unyielding one"), so only the "uni-" words that sound like "you" are
 *  listed. Most names need neither list; a renamed tile that needs another word gets a wrong article,
 *  and tileStepTitle's test is where to add it. */
const A_BEFORE_VOWEL = /^(us[aeiou]|ut[eio]|uku|ubi|ur[aio]|uni[cfloqstv]|eu|one\b|once\b)/;
const AN_BEFORE_CONSONANT = /^(hour|honest|honou?r|heir)/;

/** The first step of a law or rumor sheet, named after its tile: "A popular law", "An old rumor".
 *  The article is worked out from the name, never listed per tile, since tile names may change
 *  ("An ancient law", but "A useless law"). The owner's: a law or rumor isn't necessarily new in
 *  the fiction (DECISIONS, Screen anatomy, "Laws and rumors explained"). */
export function tileStepTitle(tileName: string): string {
	const name = tileName.trim().toLowerCase();
	const an = AN_BEFORE_CONSONANT.test(name) || (/^[aeiou]/.test(name) && !A_BEFORE_VOWEL.test(name));
	return `${an ? 'An' : 'A'} ${name}`;
}

/** What a Hailing From sheet opens with: it brings back the book's "describe the region" step
 *  (p. 35) without a field for it (the same ruling). The tile does not carry it: its tiles are
 *  drawn without a description. */
export const HAILING_FROM_OPENING =
	'Your character hails from here. Give them a holding that shows what the region is like.';

export function cardKey(slot: { suit: string; value: string }): string {
	return `${slot.suit}::${slot.value}`;
}

/** A card step's key, as `deriveClaimSteps` gives it. */
export function cardStepKey(suit: string, value: string): string {
	return `card:${suit}::${value}`;
}

export class ClaimSheet {
	readonly #inputs: ClaimSheetInputs;
	readonly #calls: ClaimSheetCalls;

	shown = $state<Shown>({ cards: [], round: 0, taken: {} });

	// Editable form state. Seeded by `seedFor`, which the component calls when the choice changes,
	// so a modal reused for a different choice starts blank.
	assetText = $state('');
	assetMarginalia = $state('');
	marginaliaText = $state('');
	lawOrRumorText = $state('');
	cardSlots = $state<CardSlot[]>([]);

	/** Which step is expanded for editing; null = all collapsed. */
	openStepKey = $state<string | null>(null);

	loadingSuggestions = $state(true);
	submitting = $state(false);
	/** The banner: a refusal's text (a stale claim's "This tile changed…", a 400's reason) or a
	 *  failed suggestion fetch. Cleared when the next submit starts. */
	error = $state('');
	/** True once a refusal's refresh found this very tile claimed: it is no one's to claim now, so
	 *  Claim is off and the banner says so, rather than every tap meeting the same 409. */
	tileTaken = $state(false);
	/** The slot whose reroll is in flight. */
	rerollingSlotKey = $state<string | null>(null);

	#seededFor = '';
	/** Where what is typed here is saved; null until seeded, and again once claimed. */
	#savedKey: string | null = null;
	/** The "Still need: …" note, and the draft it was written for. Retired for good by the first
	 *  change to that draft, until the next tap on Claim that finds the sheet unfinished. */
	#blocked = $state.raw<{ draft: string; text: string } | null>(null);
	#retired = false;

	constructor(inputs: ClaimSheetInputs, calls: ClaimSheetCalls) {
		this.#inputs = inputs;
		this.#calls = calls;
		const sheet = () => this.#inputs.sheet;
		this.isTitles = $derived(sheet().type === 'titles');
		this.isLawsRumors = $derived(sheet().type === 'laws_rumors');
		this.isLaw = $derived(isLawTile(this.#inputs.choice));
		this.choiceAssetType = $derived(sheet().choice_asset_type.toLowerCase() as AssetType);
		this.#marginaliaStep = $derived(
			this.isTitles
				? { title: "Your main character's title", text: this.marginaliaText }
				: this.isLawsRumors
					? { title: tileStepTitle(this.#inputs.choice.name), text: this.lawOrRumorText }
					: null,
		);

		// A card step is titled by the asset TYPE it makes ("Your new holding") and chipped with the
		// track CODE it feeds ("POW") — the markup renders the chip in front of the title.
		//
		// Three titles, not two (Round 3, decision 7), and a slot with no asset has its own. A card another player holds
		// used to read "Your new holding", which was wrong twice: the asset isn't new — you're
		// transferring one that already carries someone else's name and marginalia — and the string was
		// byte-identical to a MAKE step's, so on a two-card tile the ledger's two most different rows
		// wore the same label. "dave's holding" is true, and a name where the other rows say "Your new"
		// makes the two kinds of row tell apart at a glance. A slot that makes and takes nothing names
		// no asset, so its title says what happens to the asset: "Nothing to take". What it scores is
		// left to the code column, which reads ALL (owner, 2026-12-10).
		this.steps = $derived(
			deriveClaimSteps({
				assetTitle: this.#assetTitle(),
				assetText: this.assetText,
				assetMarginalia: this.assetMarginalia,
				marginalia: this.#marginaliaStep,
				cards: this.cardSlots.map((slot) => {
					const type = assetTypeLabel(slot.suit);
					const outcome = this.outcomeOf(slot);
					// A holder not on the roster can't be named, so that step falls back to "Your new".
					const holder = this.takeHolder(slot);
					return {
						key: cardKey(slot),
						title:
							outcome === 'any' ? 'Nothing to take' : holder ? `${holder.display_name}'s ${type}` : `Your new ${type}`,
						outcome,
						text: slot.text,
						needsNote: this.takeNeedsNote(slot),
						note: slot.note,
						needsTrack: this.gainsPeerFrom(slot),
						track: slot.track,
						needsPeerNote: this.writesPeerNoteFor(slot),
						peerNote: slot.peerNote,
					};
				}),
			}),
		);

		this.opening = $derived(
			this.isTitles
				? this.#inputs.choice.description
				: this.isLawsRumors
					? this.isLaw
						? LAW_WORDS
						: RUMOR_WORDS
					: HAILING_FROM_OPENING,
		);

		this.doneCount = $derived(this.steps.filter((s) => s.complete).length);
		this.ready = $derived(this.steps.length > 0 && this.doneCount === this.steps.length);

		this.shown = this.#snapshot();
	}

	// --- Derived from the props -------------------------------------------------------------

	// Assigned in the constructor, not as field initializers: they read `#inputs`, which the
	// constructor sets, and a field initializer runs before it.
	readonly isTitles: boolean;
	readonly isLawsRumors: boolean;
	readonly isLaw: boolean;
	readonly choiceAssetType: AssetType;
	readonly #marginaliaStep: { title: string; text: string } | null;
	readonly steps: ClaimStep[];
	/** The sentence the sheet opens with, saying what is being claimed. A title keeps the book's
	 *  own words (its tile's description); the others are the sheet's own, never the tile's, which
	 *  the ruling keeps clear of them. */
	readonly opening: string | undefined;
	readonly doneCount: number;
	readonly ready: boolean;

	/** The asset step's title: what the claim gives the player. A title or a law or rumor names the
	 *  asset by its type, after the thing claimed ("The artifact it gives you"); Hailing From's only
	 *  step names the holding by where it is. */
	#assetTitle(): string {
		if (!this.isTitles && !this.isLawsRumors) return 'A holding in your homeland';
		return `The ${this.#inputs.sheet.choice_asset_type.toLowerCase()} it gives you`;
	}

	/** Everything the steps are derived from, as one string. */
	#draft(): string {
		return JSON.stringify([
			this.assetText,
			this.assetMarginalia,
			this.marginaliaText,
			this.lawOrRumorText,
			this.cardSlots.map((s) => [s.text, s.note, s.track, s.peerNote]),
			this.steps,
		]);
	}

	/** The "Still need: …" note. A stale note would mislead once the player keeps editing, so the
	 *  first read that finds the draft changed retires it, and it stays retired: typing a letter and
	 *  deleting it does not bring it back. It is read on every render, so that is the next render
	 *  after an edit. (It was an effect on `steps`; a unit test cannot run an effect, and this one
	 *  needs to be tested, so the retirement is a read-time check on a plain flag. A derived's
	 *  identity would not do: read outside a live effect it is recomputed on every read.) */
	get claimBlockedReason(): string {
		const blocked = this.#blocked;
		if (!blocked) return '';
		if (!this.#retired && blocked.draft !== this.#draft()) this.#retired = true;
		return this.#retired ? '' : blocked.text;
	}

	// --- What the sheet shows ---------------------------------------------------------------

	/** Copy the table: the hands of this tile's cards, the round and what each card takes. Reads
	 *  the live props untracked, so nothing that calls it re-runs when the table moves. */
	#snapshot(): Shown {
		return untrack(() => {
			const { choice, cards, assets, round } = this.#inputs;
			return {
				cards: choice.cards.flatMap((c) =>
					cards.filter((h) => h.card_suit === c.suit && h.card_value === c.value).map((h) => ({ ...h })),
				),
				round,
				taken: Object.fromEntries(choice.cards.map((c) => [cardKey(c), takenAsset(c.suit, c.value, assets)])),
			};
		});
	}

	/** What the claim would do with this card, as the sheet shows it: make, take or no asset. */
	outcomeOf(slot: { suit: string; value: string }): SlotOutcome {
		return slotOutcome(
			this.shown.cards.find((c) => c.card_suit === slot.suit && c.card_value === slot.value),
			this.#inputs.currentPlayerID,
			this.shown.round,
		);
	}

	/** The asset this slot's card linked to when the sheet was last shown. */
	takenFor(slot: { suit: string; value: string }): Taken | null {
		return this.shown.taken[cardKey(slot)] ?? null;
	}

	/** Whether the taker writes a note on this slot's asset: a take whose asset has room for one. */
	takeNeedsNote(slot: { suit: string; value: string }): boolean {
		return this.outcomeOf(slot) === 'take' && this.shown.taken[cardKey(slot)]?.noteRoom !== false;
	}

	/** Whose asset a take step takes: the holder of the card, when the slot is a take and the
	 *  holder is on the roster; null for a make, a slot with no asset, or a holder not found. Titles a take step
	 *  (Round 3, decision 7). The one place the title's holder is decided: the string title
	 *  (`steps`, also used in "Still need: …") and the markup that draws the name in colour both
	 *  read it. */
	takeHolder(slot: { suit: string; value: string }): Player | null {
		if (this.outcomeOf(slot) !== 'take') return null;
		const holder = this.shown.cards.find((c) => c.card_suit === slot.suit && c.card_value === slot.value);
		return holder ? (this.#inputs.players.find((p) => p.id === holder.player_id) ?? null) : null;
	}

	/** Whether this slot gains a peer, and so asks for a track: a heart that makes or takes, as the
	 *  sheet shows it. */
	gainsPeerFrom(slot: { suit: string; value: string }): boolean {
		return gainsPeer(slot.suit, this.outcomeOf(slot));
	}

	/** Whether this slot's peer is made, and so also gets a marginalia on how it serves. */
	writesPeerNoteFor(slot: { suit: string; value: string }): boolean {
		return writesPeerMarginalia(slot.suit, this.outcomeOf(slot));
	}

	slotOf(step: { key: string }): CardSlot | undefined {
		return this.cardSlots.find((s) => cardStepKey(s.suit, s.value) === step.key);
	}

	/** A slot with no asset, and a take with no note to write and no peer to pick a track for, are a
	 *  plain finished row: nothing to open. A make, a take that asks for its note, and a take of a
	 *  peer (which always asks for its track) are disclosure steps. */
	isPlainRow(step: { key: string; outcome: SlotOutcome }): boolean {
		if (step.outcome === 'make') return false;
		const slot = this.slotOf(step);
		return step.outcome === 'any' || !slot || !(this.takeNeedsNote(slot) || this.gainsPeerFrom(slot));
	}

	/** Pick the track a peer serves on. Picking again changes it, and the marginalia stays. */
	pickTrack(slot: CardSlot, track: PrologueTrack): void {
		slot.track = track;
	}

	/** A note belongs to the asset it was written about. After a fresh snapshot, a slot that takes
	 *  a different asset than its note was written for drops it; one that takes the same asset
	 *  (again) keeps it, and a slot that isn't a take keeps its note in memory. */
	#reconcileNotes(): void {
		for (const slot of this.cardSlots) {
			if (this.outcomeOf(slot) !== 'take') continue;
			const id = this.shown.taken[cardKey(slot)]?.id ?? null;
			if (slot.noteAssetID != null && slot.noteAssetID !== id) slot.note = '';
			slot.noteAssetID = id;
		}
	}

	// --- What is typed, saved ---------------------------------------------------------------

	/** One claim is one player's tile in one round. */
	#keyNow(): string | null {
		return untrack(() => {
			const { gameID, sheet, choice, currentPlayerID } = this.#inputs;
			if (currentPlayerID == null) return null;
			return savedKey(
				{ gameID: Number(gameID), playerID: currentPlayerID },
				`prologue:r${this.shown.round}:claim:${sheet.type}:${choice.id}`,
			);
		});
	}

	/** Saves what is typed. The component calls this from an effect, so it reads every field
	 *  before it can return: a first call before the sheet is seeded must still watch them. */
	save(): void {
		const typed: TypedClaim = {
			assetText: this.assetText,
			assetMarginalia: this.assetMarginalia,
			marginaliaText: this.marginaliaText,
			lawOrRumorText: this.lawOrRumorText,
			cards: Object.fromEntries(
				this.cardSlots.map((s) => [
					cardKey(s),
					{ text: s.text, note: s.note, noteAssetID: s.noteAssetID, peerNote: s.peerNote },
				]),
			),
		};
		const anything =
			[typed.assetText, typed.assetMarginalia, typed.marginaliaText, typed.lawOrRumorText].some(Boolean) ||
			Object.values(typed.cards).some((c) => c.text || c.note || c.peerNote);
		writeSaved(this.#savedKey, anything ? JSON.stringify(typed) : null);
	}

	/** Puts back what was typed the last time this claim's sheet was open. */
	#restore(): void {
		const typed = readJson(readSaved(this.#savedKey), typedClaim);
		if (!typed) return;
		this.assetText = typed.assetText;
		this.assetMarginalia = typed.assetMarginalia;
		this.marginaliaText = typed.marginaliaText;
		this.lawOrRumorText = typed.lawOrRumorText;
		for (const slot of this.cardSlots) Object.assign(slot, typed.cards[cardKey(slot)]);
	}

	// --- Opening, and the choice changing ---------------------------------------------------

	/** Start the form for `choiceID` (blank, or with what was last typed there), once: the same id again is a no-op, so an unrelated
	 *  re-render that passes the same choice through can't clobber what was typed. */
	seedFor(choiceID: string): void {
		if (this.#seededFor === choiceID) return;
		this.shown = this.#snapshot();
		// Start blank so the player must author a real name — the old `[choice.name]` defaults
		// persisted literal "[The Monarch]" when left unedited (ADR-007 §7). Placeholders hint
		// without submitting.
		this.assetText = '';
		this.assetMarginalia = '';
		this.marginaliaText = '';
		this.lawOrRumorText = '';
		this.cardSlots = this.#inputs.choice.cards.map((c) => ({
			suit: c.suit,
			value: c.value,
			suggestions: [],
			text: '',
			note: '',
			noteAssetID: null,
			track: null,
			peerNote: '',
		}));
		this.#savedKey = this.#keyNow();
		// Before the notes are reconciled, so a saved note about an asset this slot no longer
		// takes is dropped like any other.
		this.#restore();
		this.#reconcileNotes();
		// The first step opens: what is claimed (a title, a law or rumor), or on Hailing From the
		// holding. A draft restored just above may have finished some steps, and the first can be
		// one of them: it opens anyway. Nothing auto-advances (ClaimChoiceModal's header).
		this.openStepKey = this.steps[0]?.key ?? 'asset';
		this.#seededFor = choiceID;
	}

	/** Fetches names for the slots that are makes and have none yet. Called once when the sheet
	 *  opens and again after a refusal, never on its own: a slot that already has names keeps them,
	 *  so the example is never reshuffled under the player's thumb. */
	async loadSuggestions(): Promise<void> {
		const wanted = this.cardSlots.filter((s) => this.outcomeOf(s) === 'make' && s.suggestions.length === 0);
		if (wanted.length === 0) {
			this.loadingSuggestions = false;
			return;
		}
		this.loadingSuggestions = true;
		try {
			for (const slot of wanted) {
				const res = await this.#calls.suggestions(this.#inputs.gameID, slot.suit);
				slot.suggestions = res.suggestions;
			}
		} catch (e) {
			this.error = e instanceof Error ? e.message : 'Could not load name suggestions.';
		} finally {
			this.loadingSuggestions = false;
		}
	}

	/** Reroll is per-slot: two card steps of the same suit draw on one pool but are named
	 *  independently, so refetching one must not disturb the other. */
	async reroll(slot: CardSlot): Promise<void> {
		this.rerollingSlotKey = cardStepKey(slot.suit, slot.value);
		try {
			const res = await this.#calls.suggestions(this.#inputs.gameID, slot.suit);
			slot.suggestions = res.suggestions;
		} catch (e) {
			this.error = e instanceof Error ? e.message : 'Could not load name suggestions.';
		} finally {
			this.rerollingSlotKey = null;
		}
	}

	// --- Stepping through the ledger --------------------------------------------------------

	/** Pressing the open step shuts it (null = all collapsed is a state the form already allows),
	 *  so the up chevron on the open step means what it says. */
	pressStep(key: string): void {
		this.openStepKey = toggleStep(this.openStepKey, key);
	}

	/** The step the Next button should jump to from `key`: the next incomplete step below it,
	 *  wrapping back to earlier incomplete ones; null when everything else is done (Next becomes
	 *  Done and just collapses). */
	nextIncompleteAfter(key: string): ClaimStep | null {
		const steps = this.steps;
		const idx = steps.findIndex((x) => x.key === key);
		return steps.slice(idx + 1).find((x) => !x.complete) ?? steps.find((x) => !x.complete && x.key !== key) ?? null;
	}

	// --- Claiming ---------------------------------------------------------------------------

	/** The Claim button. Not ready: say which steps remain, and send nothing. Already sending:
	 *  nothing, so a second tap while a claim (or the refresh after its refusal) is in flight is
	 *  ignored. */
	claim(): void {
		if (this.submitting || this.tileTaken) return;
		if (!this.ready) {
			const missing = this.steps.filter((s) => !s.complete).map((s) => s.title);
			this.#retired = false;
			this.#blocked = { draft: this.#draft(), text: `Still need: ${missing.join(', ')}.` };
			return;
		}
		void this.#submit(); // catches its own errors
	}

	async #submit(): Promise<void> {
		if (!this.ready || this.submitting || this.tileTaken) return;
		// Set before the first await: a second tap in the same task sees it and returns.
		this.submitting = true;
		this.error = '';
		// Fixed now: the sheet can have moved on to another tile or round by the reply.
		const sentKey = this.#savedKey;
		try {
			const { sheet, choice, currentPlayerID } = this.#inputs;
			const card_assets = this.cardSlots
				.filter((s) => this.outcomeOf(s) === 'make')
				.map((s) => ({ suit: s.suit, value: s.value, text: s.text.trim() }));
			const take_notes = this.cardSlots
				.filter((s) => this.takeNeedsNote(s))
				.map((s) => ({ suit: s.suit, value: s.value, text: s.note.trim() }));
			// The tracks of the peers this claim gains, and a made peer's marginalia. Always sent, an
			// empty list when the tile has no peer: a body without the field is an old tab's.
			const peer_tracks = this.cardSlots
				.filter((s) => this.gainsPeerFrom(s) && s.track)
				.map((s) => ({ suit: s.suit, value: s.value, track: s.track as PrologueTrack }));
			const peer_notes = this.cardSlots
				.filter((s) => this.writesPeerNoteFor(s))
				.map((s) => ({ suit: s.suit, value: s.value, text: s.peerNote.trim() }));
			const outcome = await this.#calls.choose(this.#inputs.gameID, {
				sheet_type: sheet.type as PrologueSheetType,
				tile_id: choice.id,
				asset_text: this.assetText.trim(),
				asset_marginalia: [this.assetMarginalia.trim()],
				marginalia_text: this.isTitles ? this.marginaliaText.trim() : undefined,
				law_or_rumor_text: this.isLawsRumors ? this.lawOrRumorText.trim() : undefined,
				card_assets,
				take_notes,
				// What this sheet shows for each card. The server refuses the claim if its own answer
				// differs, which is how a claim made on a table that has just changed is caught.
				expected_outcomes: expectedOutcomes(choice, this.shown.cards, currentPlayerID, this.shown.round),
				peer_tracks,
				peer_notes,
			});
			// Sent: forget the saved copy, and stop saving (the sheet is about to close).
			writeSaved(sentKey, null);
			if (this.#savedKey === sentKey) this.#savedKey = null;
			this.#calls.submitted(outcome);
		} catch (e) {
			this.error = e instanceof Error ? e.message : 'Could not submit your choice.';
			// A 409 means the table moved: the tile was claimed, the round turned over, or a card
			// changed. Everything typed stays.
			if (e instanceof ApiError && e.status === 409) await this.#afterStale();
		} finally {
			this.submitting = false;
		}
	}

	/** The sheet shows the table as it is now, so its rows (and the next claim's expected outcomes)
	 *  say what is true. The order is the point, and `await` enforces it: the page's reload settles
	 *  first, so the snapshot reads the new hands; the snapshot comes before the notes are
	 *  reconciled against it; and only then are suggestions fetched, for a slot that has become a
	 *  make. `submitting` stays true throughout, so a claim tapped meanwhile is ignored. */
	async #afterStale(): Promise<void> {
		await this.#calls.refresh();
		const claimedBy = untrack(() => this.#inputs.tileClaimedBy);
		if (claimedBy != null) {
			// The refusal's "changed" says less than this does. The claimer can be the player's own
			// other device (phone and laptop), which is not "another player".
			this.tileTaken = true;
			this.error =
				claimedBy === untrack(() => this.#inputs.currentPlayerID)
					? 'You already claimed this tile. Close and choose another.'
					: 'This tile was claimed by another player. Close and choose another.';
		}
		this.shown = this.#snapshot();
		this.#reconcileNotes();
		// The round may have turned over under the sheet: what is in it moves with it.
		writeSaved(this.#savedKey, null);
		this.#savedKey = this.#keyNow();
		this.save();
		void this.loadSuggestions();
	}
}
