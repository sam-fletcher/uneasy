// prologueClaim.ts — a Prologue claim in the chat: which posts make one up, and what its shut row
// and opened lines say. Drawing only: the server posts a claim as two to six log lines, and this
// reads them back into one (decisions/the-prologues-chat.md, owner, 2026-12-27). Nothing is
// removed, and a claim from before its first line carried `tile_id` (2026-12-09) is not one here.

import type { ChatPost } from '#lib/api/index.js';
import { fencedWords, splitQuotes } from './logMarkup';

/** The codes a claim's lines after its first can carry (handler/prologue.go, recordPrologueChoice).
 *  The round's own lines, which the claim that ends a round also posts, are not in it. */
const CLAIM_CODES = new Set([
	'asset.created',
	'asset.taken',
	'marginalia.added',
	'law.enacted',
	'rumor.created',
	'prologue.slot_any',
]);

function data(post: Pick<ChatPost, 'system_data'>): Record<string, unknown> {
	const d = post.system_data;
	return d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
}

const numberOr = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** A name's mark in a log body, and who it names when it has an id (handler/system_posts.go
 *  playerMark: a name that can't be marked is left plain). */
const PLAYER_MARK = /^@@(\d+)\|([^@|]*)@@$/;
/*
 * The asset's mark in each kind of claim line (handler/system_posts.go), read from the words that
 * lead to it to the LAST `**`. A claim line names one asset, so a name with `**` of its own stays
 * whole, where the feed's shortest match would cut it (and so does the line's `asset_refs`).
 */
const CREATED_MARK = / created the (?:artifact|holding|resource|peer) (\*\*.+\*\*)/s;
const NOTED_MARK = / to (\*\*.+\*\*)/s;
/** The mark, then who it was taken from (with whatever the line says after). */
const TAKEN_MARK = / took (\*\*.+\*\*) from (.+)$/s;

interface FirstLine {
	/** The claimer: the id from the post, the name as the line has it. */
	playerID: number | null;
	playerName: string;
	tile: string;
	/** The type of the tile's own asset, which says which sheet the tile is on: a title gives an
	 *  artifact, Hailing From a holding, a law or rumor a resource (game.AssetTypeForSheet). */
	assetType: string;
}

/** A claim's first line: `asset.created` with a `tile_id`, "alice claimed Underground and created the
 *  holding **…**". Null for any other post, or one that doesn't read as that. */
function readFirstLine(post: ChatPost): FirstLine | null {
	if (post.system_code !== 'asset.created' || typeof data(post).tile_id !== 'string') return null;
	const { outside } = splitQuotes(post.body);
	const m = /^(.*?) claimed (.+?) and created the (artifact|holding|resource|peer) \*\*/s.exec(outside);
	if (!m) return null;
	const mark = PLAYER_MARK.exec(m[1]);
	return {
		playerID: numberOr(data(post).creator_id),
		playerName: mark ? mark[2] : m[1],
		tile: m[2],
		assetType: m[3],
	};
}

/** Whether `post` starts a claim. */
export function startsClaim(post: ChatPost): boolean {
	return readFirstLine(post) != null;
}

/** Whether `post` is the next line of the claim that `first` started. A claim's posts are written in
 *  one transaction, so they share its `created_at`; the codes are what keep out everything else that
 *  can land at the same instant (the round's lines, an unsent message's stand-in, which has no code).
 *  A new `tile_id` on an `asset.created` is another claim, even at the same time
 *  (`prologue.slot_any` carries its own claim's `tile_id`, so only `asset.created` starts one). */
export function continuesClaim(first: ChatPost, post: ChatPost): boolean {
	if (post.system_code == null || !CLAIM_CODES.has(post.system_code)) return false;
	if (post.system_code === 'asset.created' && data(post).tile_id != null) return false;
	return post.created_at === first.created_at;
}

/**
 * The posts at the start of a window that are a claim's lines without the claim's first line, which
 * an older page will bring: they are drawn as they are until it does, and then fold into its row.
 * A caller holding the reader's place by a post must pick one after these. A main event's asset
 * lines at the start of a window pass for them too, which only moves that choice.
 */
export function orphanClaimLines(posts: readonly ChatPost[]): ReadonlySet<number> {
	const ids = new Set<number>();
	for (const post of posts) {
		if (!continuesClaim(posts[0], post)) break;
		ids.add(post.id);
	}
	return ids;
}

/** The mark before the tile's name: the note sheet for a title, the scales for a law, the bubbles
 *  for a rumor, the map pin for Hailing From. A LogMark family. */
export type TileGlyph = 'marginalia' | 'law' | 'rumor' | 'place';

export interface ClaimNote {
	/** The post the note came on: the claim's first line for the note on the tile's own asset. */
	post: ChatPost;
	/** The note's words, as a log body (`fencedWords`). */
	body: string;
}

export type ClaimLine =
	/** A law or rumor: its icon in gold and its words. */
	| { kind: 'words'; post: ChatPost; family: 'law' | 'rumor'; body: string }
	/** An asset, with the notes this claim wrote on it. `title` is the main character the tile's
	 *  note went on, `tile` the tile's own asset, `made` one made from a card, `taken` a take. */
	| {
			kind: 'asset';
			post: ChatPost;
			from: 'title' | 'tile' | 'made' | 'taken';
			assetID: number | null;
			body: string;
			notes: ClaimNote[];
	  }
	/** "No other asset, 16 on every track", or the line's own words where it records no points. */
	| { kind: 'no-asset'; post: ChatPost; body: string }
	/** A line that doesn't read as any of those: drawn as it is, so nothing is lost. */
	| { kind: 'other'; post: ChatPost };

export interface Claim {
	/** The claim's first post: what the row is keyed on and jumps to. */
	postID: number;
	playerID: number | null;
	playerName: string;
	tile: string;
	/** Null while a law or rumor's own line hasn't arrived: the resource alone doesn't say which. */
	glyph: TileGlyph | null;
	/** Assets this claim made (the tile's own included) and took. Laws and rumors aren't counted. */
	made: number;
	taken: number;
	/** In the order drawn: the law, rumor or title's note; the tile's asset; assets made from cards;
	 *  assets taken; then no other asset (ruled, `PC4-22`). */
	lines: ClaimLine[];
}

/** "Took **Name** from @@2|carol@@": the take's line in the claim's few words. */
function takeWords(post: ChatPost): string | null {
	const m = TAKEN_MARK.exec(splitQuotes(post.body).outside);
	return m ? `Took ${m[1]} from ${m[2]}` : null;
}

/** "No other asset, 16 on every track". A line from 9 or 10 December 2026 records no points and keeps
 *  its own words: the test is the missing `points`, not the date. */
function noAssetWords(post: ChatPost): string {
	const points = data(post).points;
	return typeof points === 'number' ? `No other asset, ${points} on every track` : post.body;
}

/**
 * Reads a claim from its posts, first line first (`startsClaim`, then `continuesClaim`). Names and
 * notes come from the lines' own bodies, so they stay as they were at the time.
 */
export function readClaim(posts: readonly ChatPost[]): Claim {
	const first = posts[0];
	// The grouping only starts a claim on a line that reads.
	const head = readFirstLine(first)!;
	const words: ClaimLine[] = [];
	const made: ClaimLine[] = [];
	const taken: ClaimLine[] = [];
	const noAsset: ClaimLine[] = [];
	const others: ClaimLine[] = [];
	/** Every asset line, by its asset, so a note finds the one it was written on. */
	const byAsset = new Map<number, Extract<ClaimLine, { kind: 'asset' }>>();
	let tileLine: ClaimLine | null = null;
	let madeCount = 0;
	let takenCount = 0;
	let glyph: TileGlyph | null =
		head.assetType === 'artifact' ? 'marginalia' : head.assetType === 'holding' ? 'place' : null;

	function assetLine(post: ChatPost, from: 'title' | 'tile' | 'made' | 'taken', body: string) {
		const assetID = numberOr(data(post).asset_id);
		const line = { kind: 'asset' as const, post, from, assetID, body, notes: [] as ClaimNote[] };
		if (assetID != null && !byAsset.has(assetID)) byAsset.set(assetID, line);
		return line;
	}

	for (const post of posts) {
		const { outside, quotes } = splitQuotes(post.body);
		switch (post.system_code) {
			case 'asset.created': {
				madeCount++;
				const mark = CREATED_MARK.exec(outside)?.[1];
				if (mark == null) {
					others.push({ kind: 'other', post });
					break;
				}
				const isTile = post === first;
				const line = assetLine(post, isTile ? 'tile' : 'made', mark);
				// The line that made it carries the notes it was made with ("with marginalia: “…”").
				line.notes.push(...quotes.map((q) => ({ post, body: fencedWords(q) })));
				if (isTile) tileLine = line;
				else made.push(line);
				break;
			}
			case 'asset.taken': {
				takenCount++;
				const body = takeWords(post);
				if (body == null) others.push({ kind: 'other', post });
				else taken.push(assetLine(post, 'taken', body));
				break;
			}
			case 'marginalia.added': {
				const assetID = numberOr(data(post).asset_id);
				const note = quotes.length > 0 ? { post, body: fencedWords(quotes[0]) } : null;
				const mark = NOTED_MARK.exec(outside)?.[1];
				if (note == null || mark == null) {
					others.push({ kind: 'other', post });
					break;
				}
				// A note on an asset the claim made or took sits under it. Any other is the title's,
				// on the main character, which this claim neither made nor took.
				const owner = assetID == null ? undefined : byAsset.get(assetID);
				if (owner) owner.notes.push(note);
				else words.push({ ...assetLine(post, 'title', mark), notes: [note] });
				break;
			}
			case 'law.enacted':
			case 'rumor.created': {
				const family = post.system_code === 'law.enacted' ? 'law' : 'rumor';
				glyph = family;
				if (quotes.length === 0) others.push({ kind: 'other', post });
				else words.push({ kind: 'words', post, family, body: fencedWords(quotes[0]) });
				break;
			}
			case 'prologue.slot_any':
				noAsset.push({ kind: 'no-asset', post, body: noAssetWords(post) });
				break;
			default:
				others.push({ kind: 'other', post });
		}
	}

	return {
		postID: first.id,
		playerID: head.playerID,
		playerName: head.playerName,
		tile: head.tile,
		glyph,
		made: madeCount,
		taken: takenCount,
		lines: [...words, ...(tileLine ? [tileLine] : []), ...made, ...taken, ...noAsset, ...others],
	};
}

/*
 * What a screen reader hears before a line or a note inside an open claim: what the sentence it
 * replaces and the icon and colour beside it say ("alice created the holding X"). Never drawn.
 */

/** Before a line: "Law:", "Holding, from the tile:". None for "No other asset", which says it. */
export function claimLineWords(line: Exclude<ClaimLine, { kind: 'other' }>, assetType: string | null): string {
	if (line.kind === 'words') return line.family === 'law' ? 'Law:' : 'Rumor:';
	if (line.kind === 'no-asset') return '';
	if (line.from === 'title') return 'Main character:';
	const type = assetType ? assetType[0].toUpperCase() + assetType.slice(1) : 'Asset';
	return line.from === 'tile' ? `${type}, from the tile:` : `${type}:`;
}

/** Before a note. A title's note is what the tile gave; its sheet is gold for the same reason. */
export function claimNoteWords(line: Extract<ClaimLine, { kind: 'asset' }>): string {
	return line.from === 'title' ? 'Note, from the tile:' : 'Note:';
}

/** "2 made, 1 taken". Made comes first and a zero taken is never written (ruled). */
export function claimCounts(claim: Pick<Claim, 'made' | 'taken'>): string {
	return claim.taken > 0 ? `${claim.made} made, ${claim.taken} taken` : `${claim.made} made`;
}

/** The shut row, as a screen reader hears it: "alice claimed Underground: 2 made, 1 taken". */
export function claimRowLabel(claim: Claim): string {
	return `${claim.playerName} claimed ${claim.tile}: ${claimCounts(claim)}`;
}
