// Slots: how a sentence built away from the markup keeps its names.
//
// A component can't go inside a string, and some wording is built in plain .ts
// (the Make Demands option lines, the festivity host's Mar list, the make and mar
// option texts, the Spread Propaganda interferer tally). Such a builder writes a slot where a name goes and
// the panel draws the finished string with <SlotText>, which turns each slot into a
// <PlayerName>. Two kinds:
//
//   {target}, {host}, …   a named slot: the caller says who fills it (`ids`)
//   {p12}                 player 12, for a builder that takes a `nameOf(id)`:
//                         pass `playerSlot` as it and the ids come out the other side
//   {a7}                  asset 7, drawn italic by <AssetName>; <SlotText> needs `assets`
//
// A player slot may end in 's for the possessive (`{preparer's}`), and a capital first letter
// (`{Preparer}`) starts a sentence: both matter where <SlotText> reads names as "you" (`reader`).

// The named slots, in one place. A builder writes one where a name goes; the panel that draws
// the text says who fills it (`ids` on <SlotText>, or `slots` on <Buffet>).
/** The preparer of a Make Demands' target plan. */
export const TARGET_SLOT = '{target}';
/** The preparer of the Make Demands itself. */
export const DEMANDER_SLOT = '{demander}';
/** The preparer of the plan whose option is being picked. */
export const PREPARER_SLOT = '{preparer}';
/** The host of a Host Festivity. */
export const HOST_SLOT = '{host}';

/** The slot for player `id`: pass as a `nameOf` to a builder that names players. */
export function playerSlot(id: number): string {
	return `{p${id}}`;
}

/** The slot for asset `id`: it comes out italic, as every asset name does. */
export function assetSlot(id: number): string {
	return `{a${id}}`;
}

/** `{p12}` as `{p12's}`; words that are not a slot take a plain 's. */
export function possessiveSlot(slot: string): string {
	return slot.startsWith('{') ? slot.replace(/\}$/, "'s}") : `${slot}'s`;
}

/** One cut of a sentence: words, the player a slot names (null: no one fills it), or an asset. */
export type SlotPart =
	{ text: string } | { playerID: number | null; possessive?: true; start?: true } | { assetID: number };

/** `text` cut at its slots. A `{…}` that names no slot in `ids` is left as written. */
export function splitSlots(text: string, ids: Record<string, number | null> = {}): SlotPart[] {
	const out: SlotPart[] = [];
	for (const piece of text.split(/(\{[A-Za-z_0-9]+(?:'s)?\})/)) {
		const slot = /^\{([A-Za-z_0-9]+?)('s)?\}$/.exec(piece);
		const key = slot ? slot[1].charAt(0).toLowerCase() + slot[1].slice(1) : '';
		const playerSlotID = /^p(\d+)$/.exec(key);
		const assetSlotID = /^a(\d+)$/.exec(key);
		const flags = {
			...(slot?.[2] ? { possessive: true as const } : {}),
			...(slot && slot[1] !== key ? { start: true as const } : {}),
		};
		if (slot && key in ids) out.push({ playerID: ids[key], ...flags });
		else if (slot && playerSlotID) out.push({ playerID: Number(playerSlotID[1]), ...flags });
		else if (slot && assetSlotID && !slot[2]) out.push({ assetID: Number(assetSlotID[1]) });
		else if (piece) {
			// Words stay one piece: a brace that is no slot joins the text around it.
			const last = out[out.length - 1];
			if (last && 'text' in last) last.text += piece;
			else out.push({ text: piece });
		}
	}
	return out;
}

/**
 * The same sentence as plain words, for what can't hold a component: an `aria-label`, a tooltip.
 * Assistive tech reads text, not colour, so a label is built from this and never from a slot.
 */
export function plainSlots(
	text: string,
	who: {
		players: { id: number; display_name: string }[];
		assets?: { id: number; name: string }[];
		ids?: Record<string, number | null>;
		/** The player a `reader` <SlotText> reads as "you", so a label matches what is drawn. */
		readerID?: number | null;
	},
): string {
	return splitSlots(text, who.ids ?? {})
		.map((part) => {
			if ('text' in part) return part.text;
			if ('assetID' in part) return who.assets?.find((a) => a.id === part.assetID)?.name ?? '?';
			const player = who.players.find((p) => p.id === part.playerID);
			if (player && player.id === who.readerID) {
				const word = part.possessive ? 'your' : 'you';
				return part.start ? word.charAt(0).toUpperCase() + word.slice(1) : word;
			}
			return (player?.display_name ?? '?') + (part.possessive ? "'s" : '');
		})
		.join('');
}
