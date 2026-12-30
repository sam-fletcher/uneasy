// seenDots.svelte.ts — what on the table page is new to this player: the markers behind the dots on
// Laws, Rumors, the Rankings podium and the Tones row, the reports that move them, and the re-read
// of them (and of chat's) on the way back to the tab. Made during the page's set-up, since it
// registers effects in the page's lifetime.

import {
	getSeenMarkers,
	listLaws,
	listRumors,
	markLawsSeen,
	markRankingsSeen,
	markRumorsSeen,
	markTonesSeen,
	type Game,
	type Law,
	type Rumor,
	type ToneTopic,
	type Treaty,
	type Truth,
} from '#lib/api/index.js';
import { countUnread, type ChatFeedContext } from '#lib/chat/chatFeed.js';
import { hasNewEntries, seenThrough, type Revisioned } from '#lib/record/lawsRumorsSeen.js';
import { latestRankingUpdate, rankingsDot } from '#lib/record/rankingsSheet.js';
import type { RecordTab } from '#lib/components/table/panes.js';
import {
	dotBeforeOwnWrite,
	ownWriteMovesMarker,
	tonesDot,
	tonesSeenThrough,
	withToneRev,
} from '#lib/tones/tonesSeen.js';
import {
	advanceRankingsMarker,
	advanceTonesMarker,
	chatOnScreenForDivider,
	dividerMarkerAfterReread,
	mergeSeenMarkers,
	rereadCouldClearADot,
} from './seenMarkers.js';

export interface SeenDotsDeps {
	gameID: () => string;
	game: () => Game | null;
	viewerID: () => number | null;
	laws: () => Law[];
	treaties: () => Treaty[];
	rumors: () => Rumor[];
	truths: () => Truth[];
	toneTopics: () => ToneTopic[];
	setToneTopics: (topics: ToneTopic[]) => void;
	tonesOpen: () => boolean;
	recordShown: () => boolean;
	recordTab: () => RecordTab;
	chatShown: () => boolean;
	chatFeed: ChatFeedContext;
	hasUnreadChat: () => boolean;
}

export function createSeenDots(deps: SeenDotsDeps) {
	// True once the window has been hidden since the last re-read
	// (rereadSeenMarkers clears it). A hidden window has nobody reading at the
	// divider, even when Chat is docked on screen; a return by focus alone never
	// sets it. Plain, not $state: nothing renders from it. Starts false on each
	// mount, so a table the player moves to starts clean.
	let hiddenSinceReread = false;
	// Chat's read marker as the window was hidden. Coming back, a visible Chat
	// column reads the new messages itself before the re-read looks, so the
	// marker it compares against must be the one from before the window went away.
	let chatReadWhenHidden = 0;

	// ── Laws and Rumors: what is new to me ────────────────────────────────────
	// The server keeps the highest `rev` of each list this player has seen
	// (lib/record/lawsRumorsSeen). null until the first load says, so nothing lights up
	// for a marker nobody has read yet. Not snapshotted: a table painted from
	// the cache shows no dots until a load (tableLoad) has landed.
	let lawsSeenRev = $state<number | null>(null);
	let rumorsSeenRev = $state<number | null>(null);
	// The Laws tab lists laws and treaties under one marker, so everything that
	// asks "is anything on Laws new?" reads both: the dot, the report that
	// clears it, and the re-read that catches up the writer.
	const lawsTabEntries = $derived<Revisioned[]>([...deps.laws(), ...deps.treaties()]);
	// The Rumors tab, likewise, lists rumors and truths under one marker.
	const rumorsTabEntries = $derived<Revisioned[]>([...deps.rumors(), ...deps.truths()]);
	const lawsNew = $derived(lawsSeenRev != null && hasNewEntries(lawsTabEntries, lawsSeenRev));
	const rumorsNew = $derived(rumorsSeenRev != null && hasNewEntries(rumorsTabEntries, rumorsSeenRev));
	// The podium's dot (migration 064): the last rank update this player has
	// seen, named by the row it falls after. null = none seen; undefined = not
	// known yet, or a server that doesn't send it, which shows no dot. The
	// game's latest update comes from phase and current_row (latestRankingUpdate),
	// so the dot lights on the row advance, for every seat.
	let rankingsSeenUpdate = $state<number | null | undefined>(undefined);
	const latestUpdate = $derived(latestRankingUpdate(deps.game()));
	const rankingsNew = $derived(rankingsDot(latestUpdate, rankingsSeenUpdate));

	// The sheet reports each update the player has had on screen: as it opens,
	// and again if one lands while it is open (so the dot never lights under
	// their eyes). Optimistic and best effort, like Laws: the dot clears at once,
	// the server keeps the higher of two devices' reports, and a miss only leaves
	// the dot up on another device.
	function reportRankingsSeen(update: number) {
		if (rankingsSeenUpdate === undefined) return; // not loaded, or an older server
		if (rankingsSeenUpdate !== null && update <= rankingsSeenUpdate) return;
		rankingsSeenUpdate = update;
		markRankingsSeen(deps.gameID(), update)
			.then((r) => {
				rankingsSeenUpdate = advanceRankingsMarker(rankingsSeenUpdate, r.seen_update);
			})
			.catch(() => {
				/* best effort */
			});
	}

	// The Tones row's dot (migration 068): a tone changed since the player last had
	// the sheet open. The marker is the highest tone rev seen; null = not loaded
	// yet (no dot), undefined = a server that doesn't send it (no dot). Only the
	// header row wears the dot, and it is deliberately not rolled up into
	// paneMarks: the Chat tab's and column name's dots stay for messages
	// (ruled 2026-12-04). It never says who or what changed: tones are anonymous.
	let tonesSeenRev = $state<number | null | undefined>(null);
	const tonesNew = $derived(tonesDot(deps.toneTopics(), tonesSeenRev));

	// The sheet reports what it is showing, as it opens and again whenever a tone
	// lands while it is open (so a change made inside the sheet, by this player or
	// another, never leaves a dot behind). Optimistic and best effort, like Laws:
	// the dot clears at once, the server keeps the higher of two devices' reports,
	// and a miss only leaves the dot up on another device. Highest asked is kept so
	// a reply that lands lower (the server clamps) can't set off a loop of requests.
	let reportedTones = 0;
	function reportTonesSeen(rev: number) {
		if (tonesSeenRev == null || rev <= tonesSeenRev || rev <= reportedTones) return;
		reportedTones = rev;
		tonesSeenRev = rev;
		markTonesSeen(deps.gameID(), rev)
			.then((r) => {
				tonesSeenRev = advanceTonesMarker(tonesSeenRev, r.seen_rev);
			})
			.catch(() => {
				reportedTones = 0; /* best effort: the next change tries again */
			});
	}
	$effect(() => {
		if (!deps.tonesOpen()) return;
		const top = tonesSeenThrough(deps.toneTopics(), tonesSeenRev);
		if (top != null) reportTonesSeen(top);
	});

	/** The player's own tone write came back with revision `rev`. The author's own
	 *  change must not light their dot, but moving the marker to it must not
	 *  swallow other players' earlier unseen changes either (see
	 *  ownWriteMovesMarker). The server does not catch the writer up for the same
	 *  reason: the sheet reports. */
	function noteOwnToneWrite(topicID: number, rev: number | undefined) {
		if (rev === undefined) return;
		const dotBefore = dotBeforeOwnWrite(deps.toneTopics(), topicID, tonesSeenRev);
		deps.setToneTopics(withToneRev(deps.toneTopics(), topicID, rev));
		if (ownWriteMovesMarker(deps.tonesOpen(), dotBefore)) reportTonesSeen(rev);
	}

	// Opening a list (with the Public Record on screen) is what marks it seen.
	// The highest rev already reported per list is kept so a reply that lands
	// lower than asked (the server clamps) can't set off a loop of requests.
	const reportedSeen = { laws: 0, rumors: 0 };
	$effect(() => {
		if (!deps.recordShown() || deps.recordTab() === 'events') return;
		const kind = deps.recordTab() as 'laws' | 'rumors';
		const seen = kind === 'laws' ? lawsSeenRev : rumorsSeenRev;
		if (seen == null) return;
		const top = seenThrough(kind === 'laws' ? lawsTabEntries : rumorsTabEntries, seen);
		if (top == null || top <= reportedSeen[kind]) return;
		reportedSeen[kind] = top;
		const report = kind === 'laws' ? markLawsSeen : markRumorsSeen;
		report(deps.gameID(), top)
			.then((r) => {
				if (kind === 'laws') lawsSeenRev = Math.max(lawsSeenRev ?? 0, r.seen_rev);
				else rumorsSeenRev = Math.max(rumorsSeenRev ?? 0, r.seen_rev);
			})
			// Best effort: a miss only leaves a dot up. Forget the attempt so the
			// next change to the list tries again.
			.catch(() => {
				reportedSeen[kind] = 0;
			});
	});

	// Your own writing isn't new to you: the server moves the writer's marker
	// along with the write, but the client only hears about the entry. So when a
	// list gains something above my marker, ask the server for the marker again
	// (after a beat, in case the event overtook the commit). Once per newest rev,
	// so someone else's entry, which leaves the marker where it was, doesn't
	// start a loop.
	const checkedTop = { laws: 0, rumors: 0 };
	// One pending re-read per list. A newer entry replaces the one waiting, and
	// leaving the page cancels both.
	const markerRereads: { laws?: ReturnType<typeof setTimeout>; rumors?: ReturnType<typeof setTimeout> } = {};
	$effect(() => {
		for (const kind of ['laws', 'rumors'] as const) {
			const seen = kind === 'laws' ? lawsSeenRev : rumorsSeenRev;
			if (seen == null) continue;
			const top = (kind === 'laws' ? lawsTabEntries : rumorsTabEntries).reduce((m, e) => Math.max(m, e.rev), 0);
			if (top <= seen || top <= checkedTop[kind]) continue;
			checkedTop[kind] = top;
			clearTimeout(markerRereads[kind]);
			markerRereads[kind] = setTimeout(() => {
				const read = kind === 'laws' ? listLaws(Number(deps.gameID())) : listRumors(Number(deps.gameID()));
				void read
					.then((r) => {
						if (kind === 'laws') lawsSeenRev = Math.max(lawsSeenRev ?? 0, r.seen_rev);
						else rumorsSeenRev = Math.max(rumorsSeenRev ?? 0, r.seen_rev);
					})
					.catch(() => {
						/* best effort */
					});
			}, 500);
		}
	});

	// Your other devices: reading Laws, Rumors or chat there moves the markers on
	// the server, and that is private to you, so nothing is pushed here. A tab
	// that stays open would keep its dot until it reloaded. So when you come
	// back to this tab (the connection's onForeground) it asks the
	// server for the three markers and folds them in. Only forwards, so a reply
	// that was in flight while you read something here, or arrives after a later
	// one, can't bring a dot back. Best effort: a miss leaves a dot for the next
	// return.
	//
	// A read can only clear dots, so with none lit it is skipped: most returns
	// to a phone cost nothing. (A marker not loaded yet counts as worth asking.)
	async function rereadSeenMarkers() {
		// Take the hidden flag and clear it before anything else, so every path
		// below (skipped, failed or ran) leaves it false. Clearing here rather than
		// in a finally means a hide that lands while the request is in flight is
		// kept for the next re-read, not wiped by this one.
		const hidden = hiddenSinceReread;
		hiddenSinceReread = false;
		// Chat counts as unread if it is unread now, or was when the window was
		// hidden (see chatReadWhenHidden). The return itself may already have read
		// the messages on this device, so the dot now can be off while the news was
		// there to be re-read.
		const chatUnread =
			deps.hasUnreadChat() || (hidden && countUnread(deps.chatFeed.posts, chatReadWhenHidden, deps.viewerID()) > 0);
		if (
			!rereadCouldClearADot({
				lawsNew,
				rumorsNew,
				unreadChat: chatUnread,
				rankingsNew,
				tonesNew,
				tones: tonesSeenRev,
				laws: lawsSeenRev,
				rumors: rumorsSeenRev,
			})
		)
			return;
		try {
			const fresh = await getSeenMarkers(deps.gameID());
			const chatRead = hidden ? chatReadWhenHidden : deps.chatFeed.lastReadPostID;
			const current = {
				laws: lawsSeenRev,
				rumors: rumorsSeenRev,
				chat: deps.chatFeed.lastReadPostID,
				rankings: rankingsSeenUpdate,
				tones: tonesSeenRev,
			};
			const next = mergeSeenMarkers(current, fresh);
			// Chat's "4 new" divider has its own rule (dividerMarkerAfterReread):
			// it follows the dot only when chat was read on another device and Chat
			// is off screen, or the window was hidden since the last re-read (nobody
			// could have been reading at it). A window that stayed visible keeps its
			// divider even with Chat docked on screen. A divider this device's own
			// reading left behind also survives a return that only moved Laws or Rumors.
			deps.chatFeed.initialReadMarker = dividerMarkerAfterReread(
				{
					divider: deps.chatFeed.initialReadMarker,
					chat: chatRead,
					chatOnScreen: chatOnScreenForDivider(deps.chatShown(), hidden),
				},
				fresh,
			);
			if (next === current) return;
			lawsSeenRev = next.laws;
			rumorsSeenRev = next.rumors;
			deps.chatFeed.lastReadPostID = next.chat;
			rankingsSeenUpdate = next.rankings;
			tonesSeenRev = next.tones;
		} catch {
			/* best effort */
		}
	}

	function landMarkers(seen: { laws: number; rumors: number; rankings?: number | null; tones?: number }) {
		lawsSeenRev = seen.laws;
		rumorsSeenRev = seen.rumors;
		// Forward only: this read may have been in flight while the sheet
		// reported a newer update here. An older server omits the field,
		// which leaves it unknown and the dot dark.
		rankingsSeenUpdate = advanceRankingsMarker(rankingsSeenUpdate, seen.rankings);
		// Same, for the Tones row's dot (migration 068).
		tonesSeenRev = advanceTonesMarker(tonesSeenRev, seen.tones);
	}

	// Set on hide only; the return that follows is what reads it, and
	// rereadSeenMarkers clears it.
	function listenHidden() {
		const onHidden = () => {
			if (document.visibilityState !== 'hidden') return;
			hiddenSinceReread = true;
			chatReadWhenHidden = deps.chatFeed.lastReadPostID;
		};
		document.addEventListener('visibilitychange', onHidden);
		return () => document.removeEventListener('visibilitychange', onHidden);
	}

	return {
		get lawsSeenRev() {
			return lawsSeenRev;
		},
		get rumorsSeenRev() {
			return rumorsSeenRev;
		},
		get lawsNew() {
			return lawsNew;
		},
		get rumorsNew() {
			return rumorsNew;
		},
		get latestUpdate() {
			return latestUpdate;
		},
		get rankingsNew() {
			return rankingsNew;
		},
		get tonesNew() {
			return tonesNew;
		},
		/** What a load of the table says each marker is. */
		landMarkers,
		reportRankingsSeen,
		noteOwnToneWrite,
		rereadSeenMarkers,
		listenHidden,
		/** Leaving the page cancels the re-reads still waiting. */
		destroy() {
			clearTimeout(markerRereads.laws);
			clearTimeout(markerRereads.rumors);
		},
	};
}
