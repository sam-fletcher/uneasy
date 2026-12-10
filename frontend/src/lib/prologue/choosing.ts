// choosing.ts — pure helpers for the Prologue "choosing" accordion
// (Sessions 1–2 of adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md).

import type {
	PrologueSheet,
	PrologueChoice,
	PrologueClaim,
	PrologueSheetType,
	PrologueTrack,
	PlayerCardRow,
	Asset,
	Player,
} from '#lib/api/index.js';
import { cardRank } from './refund';
import { MAX_MARGINALIA } from './marginaliaCap';

export type CardSuit = 'C' | 'D' | 'S' | 'H';
/** The three ranked tracks' suits. Hearts are wild and rank nothing on their
 *  own — they're declared as a suit during the hearts step instead. */
export type TrackSuit = 'C' | 'D' | 'S';

const TRACK_SUITS: TrackSuit[] = ['C', 'D', 'S'];

/**
 * The two things a suit tells you, in one table.
 *
 * Every card glyph in the choosing view carries both readings at once — the
 * asset it makes *and* the ranking track it feeds — and until now the UI only
 * ever taught the first. Worse, the two readings collide (♠ makes an artifact
 * but raises Esteem), so a player who learns one meaning is actively misled
 * about the other. One table, so the legend and the sheet headers can't drift.
 *
 * Ordered Power → Knowledge → Esteem to match TrackBoard's columns, with the
 * wild heart last.
 */
export const SUIT_MEANINGS: {
	suit: CardSuit;
	/** Asset type this suit makes (PROLOGUE_RULES.md "Making Card Assets"). */
	assetType: string;
	/** Ranking track this suit is counted on; null for the wild heart. */
	track: string | null;
	/** Three-letter code the UI shows instead of the suit (Round 2, decision
	 *  1). Same table as the other two readings so the headers, legend and
	 *  tile chips cannot drift apart. */
	code: string;
}[] = [
	{ suit: 'C', assetType: 'Holding', track: 'Power', code: 'POW' },
	{ suit: 'D', assetType: 'Resource', track: 'Knowledge', code: 'KNO' },
	{ suit: 'S', assetType: 'Artifact', track: 'Esteem', code: 'EST' },
	{ suit: 'H', assetType: 'Peer', track: null, code: 'ANY' },
];

/** Whether a Laws & Rumors tile writes a law (else a rumor). Read from the tile's
 *  `kind`, which the server's sheet sets: neither its name nor its id says so, and
 *  both may change. */
export function isLawTile(choice: Pick<PrologueChoice, 'kind'>): boolean {
	return choice.kind === 'law';
}

/** Track name for a ranked suit, e.g. 'C' → 'Power'. Empty for an unknown
 *  suit or the wild heart, which ranks nothing by itself. */
export function trackLabel(suit: string): string {
	return SUIT_MEANINGS.find((m) => m.suit === suit)?.track ?? '';
}

/**
 * The three-letter code shown in place of a suit ('C' → 'POW'). Empty for an
 * unknown suit.
 *
 * The heart gets a code rather than a glyph: it is categorically different (a
 * track you haven't picked yet, not a track), but a picture for the fourth
 * member of a set of words breaks the set and forces a legend. It earns a
 * *treatment* instead — the dashed border in shared/trackCode.css, borrowing
 * the old difficulty meter's dashed-means-not-yet idiom.
 *
 * That code is 'ANY' (Round 3, decision 1). POW/KNO/EST are the first syllable
 * of the track's own name, which is why they need no legend — the reader
 * expands them without being taught. 'WLD' broke that property: it abbreviated
 * "wild", a term of art the app never says out loud, so the legend row had to
 * spend a sentence explaining it. 'ANY' is the plain word for what the card
 * does and restores the property.
 *
 * Deliberately, the *identifiers* did not follow (Round 3, decision 2). `wild`
 * is the concept — a card with no track yet; `ANY` is the label that concept
 * wears on screen. Three layers, on purpose: the API says heart (storage), the
 * code says wild, the screen says ANY. So SheetTrackProfile.wild and friends keep
 * their names. (There was a dashed `.track-code.wild` box until the Round 8
 * redesign made codes plain text: the word ANY says it, and the dash survives
 * only on the board's marks for an ANY card, which have no word.)
 */
export function trackCode(suit: string): string {
	return SUIT_MEANINGS.find((m) => m.suit === suit)?.code ?? '';
}

/**
 * The same three-letter code, addressed by track rather than by suit
 * ('power' → 'POW').
 *
 * Everything that draws a code during the *choosing* view holds a card, and a
 * card knows its suit — hence `trackCode`. The declare step is the other way
 * round: it holds a track (the step the server is on, or the track a spent ANY
 * card was locked into) and needs the code for it. Reading it back out of
 * SUIT_MEANINGS rather than typing 'POW' keeps the rename property Round 3
 * bought — one row moves the whole UI.
 */
export function codeForTrack(track: PrologueTrack): string {
	return SUIT_MEANINGS.find((m) => m.track?.toLowerCase() === track)?.code ?? '';
}

/** The track's own name in title case ('power' → 'Power'), from the same
 *  table — so a heading and a column header can't disagree about casing. */
export function labelForTrack(track: PrologueTrack): string {
	return SUIT_MEANINGS.find((m) => m.track?.toLowerCase() === track)?.track ?? '';
}

/** Asset type a suit makes, lowercased for running text ('C' → 'holding'). */
export function assetTypeLabel(suit: string): string {
	return (SUIT_MEANINGS.find((m) => m.suit === suit)?.assetType ?? 'asset').toLowerCase();
}

/**
 * The same asset type as the four-member union `AssetTypeIcon` and the API
 * use ('C' → 'holding'), so a tile chip or a legend row can draw the icon
 * straight from the one table.
 *
 * Falls back to 'resource' for an unknown suit rather than widening every
 * caller to a nullable: the icon is decoration beside the code that carries
 * the meaning, and no unknown suit can reach here — the prologue deck is four
 * suits, generated server-side. A vitest guard asserts every SUIT_MEANINGS row
 * really does lowercase into the union, so the cast can't rot silently.
 */
export function assetTypeFor(suit: string): Asset['asset_type'] {
	const found = SUIT_MEANINGS.find((m) => m.suit === suit);
	return found ? (found.assetType.toLowerCase() as Asset['asset_type']) : 'resource';
}

/** The heaviest a prologue card can weigh — the meter's segment count. */
export const MAX_CARD_WEIGHT = 4;

/**
 * A card's value as a 1–4 "weight" (Round 2, decision 2).
 *
 * Value is the one card property with no other expression on screen once the
 * suits are gone, and it is genuinely load-bearing: rankFromContributions
 * (refund.ts, mirroring game/prologue_refund.go) walks each player's
 * value-sorted list descending and breaks ties position by position. So it
 * gets a house segmented meter in the tile expansion — quiet, because it only
 * decides a tie, but present.
 *
 * Derived from refund.ts's VALUE_RANK rather than a second table of its own:
 * the whole point of the number is the tie-break, so a weight that disagreed
 * with the ordering that actually breaks ties would be a lie. The prologue
 * deck is exactly 16 cards (4 suits × J/Q/K/A — see game/prologue_sheets.go),
 * which lands J/Q/K/A on 1/2/3/4 with no gaps. `Card.Value` is documented as
 * accepting "A","2"–"10","J","Q","K" in general, so anything below a jack —
 * and anything unrecognised — degrades to the bottom segment instead of
 * throwing. A test guards the sheet data against ever containing one.
 */
export function cardWeight(value: string): number {
	return Math.min(Math.max(cardRank(value) - 10, 1), MAX_CARD_WEIGHT);
}

/**
 * Who holds each card right now, keyed "suit::value". Absent means nobody
 * holds it, i.e. claiming that half of the tile makes a new asset.
 *
 * Companion to cardHoldStates, which answers what a card *means for the
 * viewer*; this answers *whose* it is, which is what the take chip's corner
 * dot needs to take a colour (playerColorByID). Two questions, deliberately
 * two maps — widening the state map's values would drag its tests along for a
 * fact only the chip wants.
 */
export function cardHolders(cards: PlayerCardRow[]): Map<string, number> {
	const out = new Map<string, number>();
	for (const c of cards) out.set(`${c.card_suit}::${c.card_value}`, c.player_id);
	return out;
}

/** Where the viewer's three choices have gone. */
export interface SpentChoices {
	/** Choices spent on each sheet — the pips drawn on that category header.
	 *  Sheets the viewer hasn't spent on are absent, not zero. */
	bySheet: Map<PrologueSheetType, number>;
	/** Choices spent in total. The status line's pips still hold `3 - total`. */
	total: number;
}

/**
 * Split the viewer's claims by category.
 *
 * Pips are one object with two homes (Round 2, decision 4): the ones you still
 * hold sit in the status line, and spending one moves it down to the category
 * header you spent it on. Both readings come out of this single walk, so they
 * always add to three — a header pip that hadn't come out of the status line
 * would break the whole conceit.
 *
 * It also kills the "one from each category" misread the three stacked panels
 * created: two pips on Titles and none on Hailing From looks *normal* rather
 * than incomplete, which is what the rules actually say ("if you want three
 * titles, take three titles").
 *
 * A viewer with no player row (spectator, or not yet resolved) has spent
 * nothing — and the caller draws no pips at all for them.
 */
export function spentByCategory(claims: PrologueClaim[], playerID: number | null): SpentChoices {
	const bySheet = new Map<PrologueSheetType, number>();
	let total = 0;
	if (playerID == null) return { bySheet, total };
	for (const c of claims) {
		if (c.player_id !== playerID) continue;
		bySheet.set(c.sheet_type, (bySheet.get(c.sheet_type) ?? 0) + 1);
		total++;
	}
	return { bySheet, total };
}

export interface SheetTrackProfile {
	/** Ranked suits some box on this sheet supplies, in track order. */
	tracks: TrackSuit[];
	/** Ranked suits NO box on this sheet supplies — the sheet's blind spot. */
	missing: TrackSuit[];
	/** Whether any box supplies a wild heart. */
	wild: boolean;
}

/**
 * Which ranking tracks a sheet can and cannot feed.
 *
 * Each of the three sheets is missing an entire track — Titles has no ♠ at
 * all, Hailing From no ♣, Laws & Rumors no ♦ — so the category you open is
 * already a ranking decision, made before you have seen a single box. Derived
 * from the sheet data rather than hardcoded, so it tracks the rules if the
 * card pairs in game/prologue_sheets.go ever change.
 */
export function sheetTrackProfile(sheet: PrologueSheet): SheetTrackProfile {
	const seen = new Set<string>();
	for (const choice of sheet.choices) {
		for (const card of choice.cards) seen.add(card.suit);
	}
	return {
		tracks: TRACK_SUITS.filter((s) => seen.has(s)),
		missing: TRACK_SUITS.filter((s) => !seen.has(s)),
		wild: seen.has('H'),
	};
}

/**
 * What one card slot of a tile would do *for the viewer*, in the round that is open. A
 * house rule (DECISIONS, "Simultaneous Prologue rounds"); the book has only make and take.
 *
 *   make — nobody holds the card, so claiming makes its asset
 *   take — another player holds it and it has not moved this round, so claiming takes it
 *   any  — anything else: the card was made or moved this round, or the viewer already
 *          holds it. An ANY is a wild rank with no asset, and it can't be taken
 *
 * Mirrored in game/prologue_slots.go (ClaimSlotOutcome), and tested against the same table
 * of cases: the picker shows this before the claim, the claim carries it, and the server
 * refuses the claim if its own answer differs. The two must agree.
 *
 * "ANY" here is the slot's outcome. The code already calls a *heart* card an "ANY card"
 * (placeableHeartCount, refund.ts); that is a different thing, so the identifiers here say
 * "slot" or "outcome" wherever both could be meant.
 */
export type SlotOutcome = 'make' | 'take' | 'any';

/** What a slot does for `viewerID` given the card's current row, if anyone holds it. `round`
 *  is the open round. A row with no `moved_round` (a card from before rounds were recorded)
 *  reads as moved in an earlier round. */
export function slotOutcome(held: PlayerCardRow | undefined, viewerID: number | null, round: number): SlotOutcome {
	if (!held) return 'make';
	if (viewerID != null && held.player_id === viewerID) return 'any';
	if (held.moved_round != null && held.moved_round === round) return 'any';
	return 'take';
}

/** The slot outcome of every held card, keyed "suit::value". A card nobody holds is absent
 *  from the map, which means 'make'. */
export function cardHoldStates(
	cards: PlayerCardRow[],
	viewerID: number | null,
	round: number,
): Map<string, SlotOutcome> {
	const out = new Map<string, SlotOutcome>();
	for (const c of cards) out.set(`${c.card_suit}::${c.card_value}`, slotOutcome(c, viewerID, round));
	return out;
}

/** The outcome of one card of a tile, for the claim body: what the picker shows. */
export function expectedOutcomes(
	choice: Pick<PrologueChoice, 'cards'>,
	cards: PlayerCardRow[],
	viewerID: number | null,
	round: number,
): { suit: string; value: string; outcome: SlotOutcome }[] {
	return choice.cards.map((c) => ({
		suit: c.suit,
		value: c.value,
		outcome: slotOutcome(
			cards.find((h) => h.card_suit === c.suit && h.card_value === c.value),
			viewerID,
			round,
		),
	}));
}

/** The word an ANY slot wears in place of a track code. A heart's own slot reads ANY too (the
 *  track it ranks is not chosen yet; trackCode('H')), which is a different thing that happens to
 *  share the word; they are told apart by the asset icon, which an ANY slot (no asset) does not
 *  draw. Its own constant so that changing one word never changes the other. */
export const ANY_CODE = 'ANY';

/** The asset a take of this card takes, and whether the taker can write a note on it (it holds
 *  fewer than four). Null when no live asset is linked to the card. The server decides again under
 *  its lock (planClaimSlots), and an asset never loses a note, so "full" here is never wrong. */
export function takenAsset(
	suit: string,
	value: string,
	assets: Asset[],
): { id: number; name: string; noteRoom: boolean } | null {
	const a = assets.find((x) => x.linked_card_suit === suit && x.linked_card_value === value && !x.is_destroyed);
	return a ? { id: a.id, name: a.name, noteRoom: (a.marginalia ?? []).length < MAX_MARGINALIA } : null;
}

export interface StealPreview {
	/** Who holds the card right now. Callers must compare this against the
	 *  viewer before using take wording: PROLOGUE_RULES.md "Taking Card
	 *  Assets" only transfers an asset held by *another* player, and the
	 *  server no-ops a self-take. Card pairs repeat across tiles, so a card
	 *  you already hold turning up on another tile is routine. */
	ownerID: number;
	ownerName: string;
	/** Null when the holder's linked asset can't be resolved (destroyed or
	 *  not found) — callers fall back to owner-only wording. */
	assetName: string | null;
}

/**
 * What claiming this card would mean, for the tap-to-explore expansion
 * (Session 2). Null if the card is still fresh (nobody holds it, so
 * claiming it makes a new asset rather than taking one).
 */
export function stealPreview(
	suit: string,
	value: string,
	cards: PlayerCardRow[],
	assets: Asset[],
	players: Player[],
): StealPreview | null {
	const holder = cards.find((c) => c.card_suit === suit && c.card_value === value);
	if (!holder) return null;
	const ownerName = players.find((p) => p.id === holder.player_id)?.display_name ?? '?';
	const asset = assets.find((a) => a.linked_card_suit === suit && a.linked_card_value === value && !a.is_destroyed);
	return { ownerID: holder.player_id, ownerName, assetName: asset?.name ?? null };
}
