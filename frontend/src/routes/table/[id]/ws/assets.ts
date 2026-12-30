// Assets, their marginalia and their secrets.

import { EventTypes } from '#lib/sync/ws.js';
import { getVisibleSecrets } from '#lib/api/index.js';
import type { Asset, Marginalium } from '#lib/api/index.js';
import { startListRead } from './reads.js';
import type { WSContext, Handlers } from './context.js';

// The throne is established the first time a `monarch` title is claimed, and the
// flag never flips back (ADR-007). The backend sets it in the same path that
// adds the monarch-title marginalia, but emits no game-state event — so clients
// learn of it from that marginalia arriving (MarginaliaAdded for a main-character
// claim, MarginaliaUpdated for a Shake-Up title put on a note already there, or
// AssetCreated for an extra-peer claim). Flipping it here keeps the
// crown UI live without a refetch; monotonic, so re-seeing the title is a no-op.
function establishThroneIfMonarch(ctx: WSContext, marginalia: Marginalium[]) {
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

export const assetHandlers = {
	[EventTypes.AssetCreated](ctx, msg) {
		const asset = msg.payload.asset as Asset;
		if (!ctx.assets.find((a) => a.id === asset.id)) {
			ctx.assets = [...ctx.assets, asset];
		}
		// Extra-peer monarch claim (≤3-player games) arrives as a new asset
		// carrying its title marginalia — establish the throne if so.
		establishThroneIfMonarch(ctx, asset.marginalia ?? []);
	},
	[EventTypes.AssetUpdated](ctx, msg) {
		// Merged over the asset held, like asset.taken below. The server sends it whole,
		// but when it could not read the asset's marginalia or secret count after a change
		// it had saved, it sends the bare row, and the client keeps its own notes and count
		// (handler/assets.go, loadAssetEnriched). Replacing would drop them from the screen.
		const asset = msg.payload.asset as Partial<Asset> & { id: number };
		ctx.assets = ctx.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a));
	},
	[EventTypes.AssetTaken](ctx, msg) {
		// The take payload is a raw asset row — it carries the new owner_id but
		// NOT marginalia or secret_count (those aren't columns on the asset
		// table). Merge over the existing entry so we apply the ownership change
		// without dropping marginalia (a take's own marginalia arrives on its own
		// marginalia.added event, never on this one). Replacing
		// wholesale would leave marginalia undefined and crash every consumer
		// that reads it (isNeedlesslyAtRisk, AssetCardSelectable, the header
		// at-risk count), which throws inside a derived and freezes reactivity.
		const asset = msg.payload.asset as Asset;
		if (ctx.assets.some((a) => a.id === asset.id)) {
			ctx.assets = ctx.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a));
		} else {
			// An asset this client has not seen yet: the take beat its asset.created. Two Prologue
			// claims in one moment (claim B takes a card asset claim A has just made) release their
			// events in either order. Dropping the take would leave the later asset.created to insert
			// the asset under its maker; so the asset goes in now, owned by its taker, with the
			// marginalia and secret count a raw row lacks, and asset.created finds it present and
			// leaves it alone (a card asset made in a claim has no notes yet).
			ctx.assets = [
				...ctx.assets,
				{ ...asset, marginalia: asset.marginalia ?? [], secret_count: asset.secret_count ?? 0 },
			];
		}
	},
	[EventTypes.AssetLeveraged](ctx, msg) {
		const { asset_id } = msg.payload as { asset_id: number };
		ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_leveraged: true } : a));
	},
	[EventTypes.AssetRefreshed](ctx, msg) {
		const { asset_id } = msg.payload as { asset_id: number };
		ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_leveraged: false } : a));
	},
	[EventTypes.AssetDestroyed](ctx, msg) {
		const { asset_id, destroyed_at } = msg.payload as { asset_id: number; destroyed_at?: string };
		// Use the server's stamp so the tombstone order matches a reload's;
		// the client clock is only a fallback for a payload without one.
		const stamp = destroyed_at ?? new Date().toISOString();
		// Keep the asset, flagged, as a reload's list does (the server's list
		// includes destroyed assets). Panels look names up by id — "Broke bob's
		// resource" — and the retinue shows a tombstone. Every picker already
		// filters is_destroyed; dropping the row made live and reload disagree.
		ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_destroyed: true, destroyed_at: stamp } : a));
	},
	[EventTypes.MarginaliaAdded](ctx, msg) {
		const { asset_id, marginalia } = msg.payload as { asset_id: number; marginalia: Marginalium };
		applyMarginaliaAdded(ctx, asset_id, marginalia);
	},
	[EventTypes.MarginaliaUpdated](ctx, msg) {
		const { asset_id, marginalia } = msg.payload as { asset_id: number; marginalia: Marginalium };
		ctx.assets = ctx.assets.map((a) => {
			if (a.id !== asset_id) return a;
			// A title is immutable once stamped, so an update that carries none is older than the
			// stamp (a text edit and a Shake-Up claim of the same marginalia can broadcast in either
			// order). It is ignored whole, words included: the stamp's own broadcast carried the
			// claim's final words, and an older update would put the earlier ones back. Everything
			// else an update carries (the position, the torn flag, the title) is unchanged by an
			// edit, and a tear has its own event.
			const held = a.marginalia.find((m) => m.id === marginalia.id);
			if (held?.title != null && marginalia.title == null) return a;
			return { ...a, marginalia: a.marginalia.map((m) => (m.id === marginalia.id ? marginalia : m)) };
		});
		// A Shake-Up title stamped on a peer's existing marginalia arrives as an update, not an add,
		// so the monarch's claim establishes the throne here too (ADR-007).
		establishThroneIfMonarch(ctx, [marginalia]);
	},
	[EventTypes.MarginaliaTorn](ctx, msg) {
		const { asset_id, position } = msg.payload as { asset_id: number; position: number };
		ctx.assets = ctx.assets.map((a) => {
			if (a.id !== asset_id) return a;
			return {
				...a,
				marginalia: a.marginalia.map((m) => (m.position === position ? { ...m, is_torn: true } : m)),
			};
		});
	},
	[EventTypes.SecretCreated](ctx, msg) {
		// A new secret exists. Its existence is public, so bump the asset's
		// secret_count for everyone (the open/struck-eye totals stay live
		// without an asset refetch). The text stays gated — refetch visible
		// secrets so anyone with visibility picks up the content.
		const { asset_id } = msg.payload as { asset_id: number };
		ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, secret_count: a.secret_count + 1 } : a));
		refetchSecrets(ctx);
		// Liaise's look picker marks assets the preparer reads in full; this changes that.
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
	[EventTypes.SecretRevised](ctx) {
		// Only words changed (the event carries none): no count, and nobody new can read them.
		refetchSecrets(ctx);
	},
	[EventTypes.SecretVisibilityGrant](ctx, msg) {
		// No new secret — only the viewer's readable set may grow. Refetch
		// visible secrets; secret_count (existence) is unchanged.
		refetchSecrets(ctx);
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
} satisfies Handlers;
