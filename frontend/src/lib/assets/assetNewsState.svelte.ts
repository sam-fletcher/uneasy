// assetNewsState.svelte.ts — the table page's copy of the viewer's asset news
// (the blue dot on changed assets; the rules are in #lib/assets/assetNews).
//
// The server holds the news and both markers (migration 069) and pushes nothing
// to one player, so the page asks:
//   - on every (re)connect, with the rest of the table's state;
//   - when its window comes back (the dots agree across devices by checking again
//     on return, as every other dot does: DECISIONS, "The shell and the unread dots");
//   - a moment after any event that changes an asset, since the event itself says
//     nothing about who it is news to (a learned secret is news to one player,
//     and the broadcast must not say more than secret.visibility_grant already does).
// The server records news only from the Main Event on, so before it every read
// comes back empty: `refresh` does not ask while the game is in the lobby or the
// Prologue (`recordsAssetNews`). The first read of the Main Event comes from the
// page's next game-state load, which is what a phase change triggers.
//
// Opening a card or a retinue moves its marker here at once and tells the server,
// best effort: a failed write costs only a dot that comes back on the next read.
// A reply that was in flight across an opening can't bring a cleared dot back:
// `cardSeen` and the chip markers only move forwards, and an older reply never
// overwrites a newer one.

import { EventTypes } from '#lib/sync/ws.js';
import { getAssetNews, markAssetSeen, markRetinueSeen } from '#lib/api/index.js';
import type { GamePhase } from '#lib/api/types.js';
import {
	mergeRetinueSeen,
	newestID,
	newsForAsset,
	retinueSeenThrough,
	unseenNews,
	type AssetNewsItem,
} from './assetNews.js';

/** The events after which the page asks again. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a constant lookup, never mutated
export const ASSET_NEWS_EVENTS: ReadonlySet<string> = new Set<string>([
	EventTypes.AssetCreated,
	EventTypes.AssetTaken,
	EventTypes.AssetDestroyed,
	EventTypes.MarginaliaAdded,
	EventTypes.MarginaliaTorn,
	// Spread Rumors' hidden source shares the new secret with the shelter's owner.
	EventTypes.SecretCreated,
	EventTypes.SecretVisibilityGrant,
	EventTypes.WarAssetSeized,
]);

/** How long to wait after an event before asking: a take sends two events (the
 *  take and the grant), a resolution several, and one read covers them all. */
const REFRESH_DELAY_MS = 300;

/** Whether the server can hold news for a game in `phase`. The rule: news is
 *  recorded only in `main_event` and `shake_up`. The phase check is in three
 *  queries under db/queries/: `RecordAssetNews` (asset_news.sql), and the
 *  `AddSecretVisibility` and `GrantSecretVisibilityForAsset` CTEs (assets.sql).
 *  Before the Main Event a read is always empty, so it is not asked; an unknown
 *  phase (the game not loaded yet) asks nothing either. */
export function recordsAssetNews(phase: GamePhase | undefined): boolean {
	return phase !== undefined && phase !== 'lobby' && phase !== 'prologue';
}

export class AssetNewsState {
	/** The server's list of the viewer's unseen changes, as last read. */
	private news = $state<AssetNewsItem[]>([]);
	/** The card markers this device has moved since: assetID → newest change seen. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced wholesale on every write (markCard copies it), so a plain Map re-renders
	private cardSeen = $state(new Map<number, number>());
	/** The chip markers: retinue owner → newest change seen when last opened. */
	retinueSeen = $state<Record<number, number>>({});

	/** The viewer's unseen changes, this device's own openings counted. */
	readonly visible = $derived(unseenNews(this.news, this.cardSeen));

	/** Getters: the page's table id and phase are derived from the route and the
	 *  game it has loaded. */
	private readonly gameID: () => string | number;
	private readonly phase: () => GamePhase | undefined;
	private seq = 0;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(gameID: () => string | number, phase: () => GamePhase | undefined) {
		this.gameID = gameID;
		this.phase = phase;
	}

	/** Reads the news now, unless the game's phase records none yet. Best effort:
	 *  a miss keeps what the page has. */
	async refresh(): Promise<void> {
		if (!recordsAssetNews(this.phase())) return;
		const mine = ++this.seq;
		try {
			const r = await getAssetNews(this.gameID());
			if (mine !== this.seq) return; // a newer read went out after this one
			this.news = r.news ?? [];
			this.retinueSeen = mergeRetinueSeen(this.retinueSeen, r.retinues ?? {});
		} catch {
			/* best effort */
		}
	}

	/** Reads the news shortly, once for a burst of events. */
	scheduleRefresh(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.timer = null;
			void this.refresh();
		}, REFRESH_DELAY_MS);
	}

	/** The card was opened (or is open) with these changes on it: clear them.
	 *  Returns what was cleared, for the lines to wear this opening. */
	markCard(assetID: number): AssetNewsItem[] {
		const items = newsForAsset(this.visible, assetID);
		if (items.length === 0) return items;
		const top = newestID(items);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy, reassigned to cardSeen: the update is immutable
		const next = new Map(this.cardSeen);
		next.set(assetID, Math.max(top, next.get(assetID) ?? 0));
		this.cardSeen = next;
		void markAssetSeen(this.gameID(), assetID, top).catch(() => {});
		return items;
	}

	/** `ownerID`'s retinue is open: clear its chip (never a card). */
	markRetinue(ownerID: number, assets: readonly { id: number; owner_id: number }[]): void {
		const through = retinueSeenThrough(this.visible, assets, ownerID, this.retinueSeen[ownerID]);
		if (through == null) return;
		this.retinueSeen = { ...this.retinueSeen, [ownerID]: through };
		void markRetinueSeen(this.gameID(), ownerID, through).catch(() => {});
	}

	destroy(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
	}
}
