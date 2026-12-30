// Assets, their marginalia and their secrets.

import { getVisibleSecrets } from '#lib/api/index.js';
import type { Marginalium } from '#lib/api/index.js';
import { startListRead } from './reads.js';
import type { WSContext } from './context.js';

// The throne is established the first time a `monarch` title is claimed, and the
// flag never flips back (ADR-007). The backend sets it in the same path that
// adds the monarch-title marginalia, but emits no game-state event — so clients
// learn of it from that marginalia arriving (MarginaliaAdded for a main-character
// claim, MarginaliaUpdated for a Shake-Up title put on a note already there, or
// AssetCreated for an extra-peer claim). Flipping it here keeps the
// crown UI live without a refetch; monotonic, so re-seeing the title is a no-op.
export function establishThroneIfMonarch(ctx: WSContext, marginalia: Marginalium[]) {
	if (!ctx.game || ctx.game.throne_established) return;
	if (marginalia.some((m) => m.title === 'monarch')) {
		ctx.game = { ...ctx.game, throne_established: true };
	}
}

/**
 * A marginalia added to an asset, by its id: the live event's work, and also what the player's own
 * add does with the server's answer. A phone that missed the event (the connection dropped, the
 * very case a repeated add answers) has the marginalia from the answer; one that has it already
 * is left as it is.
 */
export function applyMarginaliaAdded(ctx: WSContext, assetID: number, marginalia: Marginalium): void {
	ctx.assets = ctx.assets.map((a) => {
		if (a.id !== assetID) return a;
		const already = a.marginalia.find((m) => m.id === marginalia.id);
		return already ? a : { ...a, marginalia: [...a.marginalia, marginalia] };
	});
	// Main-character monarch claim establishes the throne (ADR-007).
	establishThroneIfMonarch(ctx, [marginalia]);
}

/** The secrets this viewer can read, each with whether they may still revise it. */
export function refetchSecrets(ctx: WSContext) {
	const land = startListRead(ctx, 'secrets');
	getVisibleSecrets(ctx.gameID)
		.then((d) => land(d.secrets))
		.catch(() => {});
}
