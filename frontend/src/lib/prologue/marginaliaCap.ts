// marginaliaCap.ts — the room kept on card assets for the takes still possible.
// A house rule (DECISIONS, "Simultaneous Prologue rounds"); the book has no such cap.
//
// An asset holds at most MAX_MARGINALIA notes. A take writes a note of its own on the asset it
// takes, so a card asset must never be full while a take could still come for it. While the
// Prologue's claims are open, the notes a player adds themselves are capped below four on a card
// asset:
//
//   round 1 or 2   2   (an asset made in round 1 and not yet moved can be taken twice)
//   round 3        3   (one take is still possible)
//   every claim made, and every later phase   4
//
// The cap is on the asset's total, and only on notes a player adds themselves: a take's own note
// is exempt and always fits. Card assets only (an asset with `linked_card_suit`): nothing else can
// be taken, so only they have a reason the blocked "+" can state. Tile assets and the main
// character are never capped.
//
// Mirrored in game/prologue_marginalia_cap.go, which the server enforces (AddMarginalia, 409).
// Both are tested against the same table (marginaliaCap.test.ts, prologue_marginalia_cap_test.go).

import type { Asset } from '#lib/api/index.js';

/** The most notes any asset holds. */
export const MAX_MARGINALIA = 4;

/** The most notes an asset may hold once a player adds one. `cardAsset` is whether the asset is
 *  linked to a card; `choosingOpen` whether the Prologue's claims are still open; `round` the open
 *  round, 0 once every claim is made. */
export function playerMarginaliaCap(cardAsset: boolean, choosingOpen: boolean, round: number): number {
	if (!cardAsset || !choosingOpen) return MAX_MARGINALIA;
	if (round === 1 || round === 2) return 2;
	if (round === 3) return 3;
	return MAX_MARGINALIA;
}

/** Whether a player may add a note to an asset that already holds `total`. */
export function canAddPlayerMarginalia(
	total: number,
	cardAsset: boolean,
	choosingOpen: boolean,
	round: number,
): boolean {
	return total < playerMarginaliaCap(cardAsset, choosingOpen, round);
}

/** The first later stage at which a card asset holding `total` notes can take another from its
 *  player: a round (2 or 3), or 0 for the end of the rounds, when the cap is the usual four.
 *  `round` is the open round (1 to 3). */
export function marginaliaRoomOpensIn(total: number, round: number): number {
	for (let r = round + 1; r <= 3; r++) {
		if (playerMarginaliaCap(true, true, r) > total) return r;
	}
	return 0;
}

/** The reason a card asset's "+" is blocked, naming the stage at which it opens. The server says
 *  the same words (game.RoomKeptMessage) when a stale tab adds past the cap. */
export function roomKeptMessage(total: number, round: number): string {
	const lead = 'Room kept for the story of a take: ';
	const r = marginaliaRoomOpensIn(total, round);
	return r === 0 ? `${lead}opens when the rounds end` : `${lead}opens in round ${r}`;
}

/** What a viewer's "+" on an asset says in the Prologue's choosing: nothing to say (null) when the
 *  player may add, else the reason. `prologueRound` is the open round while the claims are open,
 *  null otherwise (a null round never caps). A full asset (four) has no "+" at all, so it is not
 *  this function's to explain. */
export function addBlockedReason(
	asset: Pick<Asset, 'marginalia' | 'linked_card_suit'>,
	prologueRound: number | null,
): string | null {
	if (prologueRound == null) return null;
	const total = (asset.marginalia ?? []).length;
	if (total >= MAX_MARGINALIA) return null;
	const cardAsset = asset.linked_card_suit != null;
	if (canAddPlayerMarginalia(total, cardAsset, true, prologueRound)) return null;
	return roomKeptMessage(total, prologueRound);
}
