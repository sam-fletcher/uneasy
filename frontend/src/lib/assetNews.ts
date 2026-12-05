// assetNews.ts — the blue "new" dot on changed assets, decided in one place.
//
// Owner, 2026-12-05 ("The blue dot on changed assets"). Three layers, each the
// blue dot meaning "new since you looked":
//
//   1. the CHIP of whichever retinue now holds a changed asset (PlayerRow). Opening
//      the retinue clears it; the cards keep theirs.
//   2. the SHUT CARD, on the mark that changed (retinue only): the type glyph for an
//      asset new to the retinue, the open eye for a learned secret, the note count
//      for an added or torn note. Opening the card clears them.
//   3. the LINES: on the opening that clears the card, each new line (note added,
//      note torn, secret learned) wears the inline dot at its end. Shut the card
//      and they're gone.
//
// The server records the changes and holds the markers (migration 069,
// handler/asset_news.go). It sends each player only their own unseen changes,
// already without their own (what you do yourself is never new to you) and with
// a learned secret only for its learner. So nothing here decides whose change
// counts: it only lays the changes out on chips, marks and lines.
//
// Pure: no Svelte, no fetches.

export type AssetNewsKind = 'arrived' | 'note_added' | 'note_torn' | 'secret_learned';

/** One change the viewer hasn't looked at (GET /tables/{id}/seen/assets). */
export interface AssetNewsItem {
	id: number;
	asset_id: number;
	kind: AssetNewsKind;
	/** The note added or torn; null for an arrival, a learned secret, and the
	 *  break that destroys a blank asset (no note to name). */
	marginalia_id: number | null;
	/** The secret learned; null otherwise. */
	secret_id: number | null;
}

/** Which marks on a shut card wear the dot. */
export interface CardMarks {
	/** The asset is new to this retinue: the dot sits on its type glyph. */
	type: boolean;
	/** A secret newly the viewer's to read: the dot sits on the open eye. */
	secrets: boolean;
	/** A note added or torn: the dot sits on the note count. */
	notes: boolean;
}

/** Which lines of an open card wear the dot at their end. */
export interface LineMarks {
	notes: ReadonlySet<number>;
	secrets: ReadonlySet<number>;
}

export const NO_LINES: LineMarks = { notes: new Set(), secrets: new Set() };

/** A card's unseen changes. */
export function newsForAsset(news: readonly AssetNewsItem[], assetID: number): AssetNewsItem[] {
	return news.filter((n) => n.asset_id === assetID);
}

/** The shut card's marks. An asset new to the retinue is new as a whole, so its
 *  notes carry no dot of their own (board SX3-20: "its notes carry no dot of
 *  their own"); a secret the viewer learned still lights the eye, which is a
 *  different thing (they can read it). Null when nothing on the card is new. */
export function cardMarks(items: readonly AssetNewsItem[]): CardMarks | null {
	if (items.length === 0) return null;
	const type = items.some((n) => n.kind === 'arrived');
	return {
		type,
		secrets: items.some((n) => n.kind === 'secret_learned'),
		notes: !type && items.some((n) => n.kind === 'note_added' || n.kind === 'note_torn'),
	};
}

/** The lines that wear the dot on the opening that clears the card. None of the
 *  notes when the asset itself is new (cardMarks says why). */
export function lineMarks(items: readonly AssetNewsItem[]): LineMarks {
	const arrived = items.some((n) => n.kind === 'arrived');
	const notes = new Set<number>();
	const secrets = new Set<number>();
	for (const n of items) {
		if (!arrived && (n.kind === 'note_added' || n.kind === 'note_torn') && n.marginalia_id != null) {
			notes.add(n.marginalia_id);
		}
		if (n.kind === 'secret_learned' && n.secret_id != null) secrets.add(n.secret_id);
	}
	return { notes, secrets };
}

/** Two openings' lines together: a change that lands while the card is open
 *  joins the lines already lit, rather than putting them out. */
export function mergeLines(a: LineMarks, b: LineMarks): LineMarks {
	if (b.notes.size === 0 && b.secrets.size === 0) return a;
	return { notes: new Set([...a.notes, ...b.notes]), secrets: new Set([...a.secrets, ...b.secrets]) };
}

/** The newest change among `items`, 0 when there are none. */
export function newestID(items: readonly AssetNewsItem[]): number {
	let top = 0;
	for (const n of items) if (n.id > top) top = n.id;
	return top;
}

/** The changes still unseen once this device's own openings are counted:
 *  `cardSeen` is the marker each card was opened at here, which a slow reply
 *  from before the opening must not undo. */
export function unseenNews(
	news: readonly AssetNewsItem[],
	cardSeen: ReadonlyMap<number, number>,
): AssetNewsItem[] {
	if (cardSeen.size === 0) return news as AssetNewsItem[];
	return news.filter((n) => n.id > (cardSeen.get(n.asset_id) ?? 0));
}

/** What the chips need of an asset: who holds it now. */
interface Held {
	id: number;
	owner_id: number;
}

/** The players whose chip wears the dot: a card their retinue holds NOW has a
 *  change newer than the chip's marker (the newest change the viewer had when
 *  they last opened that retinue). A taken asset's change lights its new
 *  holder's chip, as the ruling says ("after a take, your own"). */
export function chipDots(
	news: readonly AssetNewsItem[],
	assets: readonly Held[],
	retinueSeen: Readonly<Record<number, number>>,
): Set<number> {
	const owner = new Map(assets.map((a) => [a.id, a.owner_id]));
	const lit = new Set<number>();
	for (const n of news) {
		const o = owner.get(n.asset_id);
		if (o != null && n.id > (retinueSeen[o] ?? 0)) lit.add(o);
	}
	return lit;
}

/** The marker to report while `ownerID`'s retinue is open: the newest change on
 *  a card it holds, or null when nothing is above the marker (a request would
 *  change nothing). */
export function retinueSeenThrough(
	news: readonly AssetNewsItem[],
	assets: readonly Held[],
	ownerID: number,
	seen: number | undefined,
): number | null {
	const held = new Set(assets.filter((a) => a.owner_id === ownerID).map((a) => a.id));
	let top = 0;
	for (const n of news) if (held.has(n.asset_id) && n.id > top) top = n.id;
	return top > (seen ?? 0) ? top : null;
}

/** The chip markers with `fresh` folded in, forwards only: a reply that was in
 *  flight while a retinue was opened here can't bring its dot back. Returns
 *  `current` itself when nothing moves. */
export function mergeRetinueSeen(
	current: Readonly<Record<number, number>>,
	fresh: Readonly<Record<string, number>>,
): Record<number, number> {
	let next: Record<number, number> | null = null;
	for (const [k, v] of Object.entries(fresh)) {
		const id = Number(k);
		if (v > (current[id] ?? 0)) {
			next ??= { ...current };
			next[id] = v;
		}
	}
	return next ?? (current as Record<number, number>);
}
