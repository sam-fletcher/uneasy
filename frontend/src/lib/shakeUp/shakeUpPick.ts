// A reactor's sealed pick in a Shake-Up spend, once the server has accepted the tap.
//
// The announce and pay screens file an accepted answer under its step and lock until the step ends
// (lib/shakeUp/shakeUpStep.ts). A pick's step doesn't end when it's accepted, since it can be taken back, so
// the answer is held under its spend and round, with the controls shut, until a read says what is
// there now. The screen sends that read right after the answer, and lib/sync/latestOnly drops every read
// sent before it, so whatever lands or fails from then on went out after the server committed:
//  - a read lands: the held answer is dropped and the read drawn;
//  - a read fails: the answer is drawn on the spend on screen and the controls open again. Not for a
//    pick that resolved its round: what came of it is the server's to say, so the hold stays until a
//    read lands. If that read and its retry both fail and no event follows, that is until a
//    reconnect's resync or a reload, as for an accepted announce or commit.
// The hold is not `busy`, so a read that hangs holds no other round or step: a later read's screen is
// another round's.

import type { ShakeUpPickView, ShakeUpSnapshot } from '#lib/api/index.js';

export type OpenSpend = NonNullable<ShakeUpSnapshot['open_spend']>;

export interface AcceptedPick {
	spendID: number;
	round: number;
	viewerID: number;
	/** The viewer's pick as the server answered it; null: they took it back. */
	pick: ShakeUpPickView | null;
	/** The answer said this pick resolved the round. */
	resolved?: boolean;
}

/** Whether `open` is still drawing the round a tap was made on. */
function sameRound(open: OpenSpend | null, at: { spendID: number; round: number }): open is OpenSpend {
	return !!open && open.spend.id === at.spendID && open.round === at.round && open.round_open;
}

/** Whether the pick controls stay shut: an accepted tap is held for the round on screen. */
export function isHeld(open: OpenSpend | null, held: AcceptedPick | null): boolean {
	return held != null && sameRound(open, held);
}

/** What a failed read leaves to draw, and what is still held. */
export function afterFailedRead(
	open: OpenSpend | null,
	held: AcceptedPick | null,
): { open: OpenSpend | null; held: AcceptedPick | null } {
	if (!held || held.resolved) return { open, held };
	return { open: withMyPick(open, held), held: null };
}

/** The spend on screen with the viewer's accepted tap written on it: their pick, and their own place in
 *  who has picked and who is still owed, never anyone else's. Only for a tap that left the round open, so
 *  the owed list is never emptied: a list naming only the viewer is out of date, and stays as it is.
 *  Returns a new object, or `open` itself when that round of that spend is no longer the one open. */
export function withMyPick(open: OpenSpend | null, answer: AcceptedPick): OpenSpend | null {
	if (!sameRound(open, answer)) return open;
	const others = (ids: number[]) => ids.filter((id) => id !== answer.viewerID);
	if (answer.pick == null) {
		return {
			...open,
			my_pick: null,
			picked_ids: others(open.picked_ids),
			pending_reactor_ids: [...others(open.pending_reactor_ids), answer.viewerID],
		};
	}
	const owed = others(open.pending_reactor_ids);
	return {
		...open,
		my_pick: answer.pick,
		picked_ids: [...others(open.picked_ids), answer.viewerID],
		pending_reactor_ids: owed.length > 0 ? owed : open.pending_reactor_ids,
	};
}

/** A pick or a take-back the page sent and heard no answer to. */
export interface PickTap {
	spendID: number;
	round: number;
	viewerID: number;
	/** The move it sent; null: it took the pick back. */
	move: number | null;
}

/** Whether a read shows what a tap asked for, in the spend and round it was made on: the move landed, so
 *  the line about its lost answer has nothing left to say. A pick that resolved its round shows among that
 *  round's revealed picks. A take-back shows only while the round is still open: a round that resolved with
 *  the pick in it was not taken back. */
export function showsTap(open: OpenSpend | null, tap: PickTap): boolean {
	if (open?.spend.id !== tap.spendID) return false;
	const openRound = sameRound(open, tap);
	if (tap.move === null) return openRound && open.my_pick == null;
	if (openRound && open.my_pick?.move === tap.move) return true;
	return open.rounds.some(
		(r) => r.round === tap.round && r.picks.some((p) => p.player_id === tap.viewerID && p.move === tap.move),
	);
}
