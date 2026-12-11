// peerTrack.ts — the track a peer serves on, as the claim sheet asks for it.
//
// A heart that a claim makes or takes is a peer, and whoever gains it picks the track it serves on
// (owner, 2026-12-10; RULINGS, "Points replace the ANY bidding" and the rulings after it). The
// pick is sealed from every other player until the end of the round it is made in, so the sheet
// says so under the chips. The words here are the owner's, from the signed-off board
// (DECISIONS, "Points replace ANY: the screens").

import type { PrologueTrack } from '#lib/api/index.js';
import { labelForTrack, type SlotOutcome } from './choosing.js';

/** The three chips, in the order the tracks run. */
export const PEER_TRACKS: readonly PrologueTrack[] = ['power', 'knowledge', 'esteem'];

/** A chip's label: the track's own name, so a chip and a column header cannot disagree. */
export function peerTrackLabel(track: PrologueTrack): string {
	return labelForTrack(track);
}

/** The grey placeholder in a made peer's marginalia box, per track, swapped when the pick changes.
 *  The suggestion pool is not used: its 39 peer lines describe a peer and were not written for a
 *  track (owner, 2026-12-10). */
export const PEER_MARGINALIA_PLACEHOLDER: Record<PrologueTrack, string> = {
	power: 'Keeps the garrison loyal to you…',
	knowledge: 'Reads every letter before it is sealed…',
	esteem: 'Sings your praises at every feast…',
};

/** Whether a slot gains a peer, and so asks for a track: a heart that makes or takes. A heart with
 *  no asset (its card was made this round, or the claimer holds it) gains no peer. */
export function gainsPeer(suit: string, outcome: SlotOutcome): boolean {
	return suit === 'H' && outcome !== 'any';
}

/** Whether the peer's serving marginalia is written: a make only. A taken peer already has its
 *  maker's, and takes the take's own note alone, so a card asset cannot overflow its four. */
export function writesPeerMarginalia(suit: string, outcome: SlotOutcome): boolean {
	return suit === 'H' && outcome === 'make';
}

/** The padlock line under the chips: only the claimer sees the track until the open round ends. A
 *  made peer's marginalia shows at once, because sealing it is a later item
 *  (`prologue-seal-serving-marginalia`). */
export function padlockLine(round: number, made: boolean): string {
	const sealed = `Only you see the track until round ${round} ends.`;
	return made ? `${sealed} The marginalia shows at once.` : sealed;
}
