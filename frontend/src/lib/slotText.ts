// Slots: how a sentence built away from the markup keeps its names.
//
// A component can't go inside a string, and some wording is built in plain .ts
// (the Make Demands option lines, the festivity stand-in options, the Spread
// Propaganda interferer tally). Such a builder writes a slot where a name goes and
// the panel draws the finished string with <SlotText>, which turns each slot into a
// <PlayerName>. Two kinds:
//
//   {target}, {host}, …   a named slot: the caller says who fills it (`ids`)
//   {p12}                 player 12, for a builder that takes a `nameOf(id)`:
//                         pass `playerSlot` as it and the ids come out the other side

// The named slots, in one place. A builder writes one where a name goes; the panel that draws
// the text says who fills it (`ids` on <SlotText>, or `slots` on <Buffet>).
/** The preparer of a Make Demands' target plan. */
export const TARGET_SLOT = '{target}';
/** The preparer of the Make Demands itself. */
export const DEMANDER_SLOT = '{demander}';
/** The host of a Host Festivity. */
export const HOST_SLOT = '{host}';

/** The slot for player `id`: pass as a `nameOf` to a builder that names players. */
export function playerSlot(id: number): string {
	return `{p${id}}`;
}

/** One cut of a sentence: words, or the player a slot names (null: no one fills it). */
export type SlotPart = { text: string } | { playerID: number | null };

/** `text` cut at its slots. A `{…}` that names no slot in `ids` is left as written. */
export function splitSlots(text: string, ids: Record<string, number | null> = {}): SlotPart[] {
	const out: SlotPart[] = [];
	for (const piece of text.split(/(\{[a-z_0-9]+\})/)) {
		const key = piece.slice(1, -1);
		const playerSlotID = /^p(\d+)$/.exec(key);
		if (piece.startsWith('{') && piece.endsWith('}') && key in ids) out.push({ playerID: ids[key] });
		else if (piece.startsWith('{') && playerSlotID) out.push({ playerID: Number(playerSlotID[1]) });
		else if (piece) {
			// Words stay one piece: a brace that is no slot joins the text around it.
			const last = out[out.length - 1];
			if (last && 'text' in last) last.text += piece;
			else out.push({ text: piece });
		}
	}
	return out;
}
