<!--
	ChatPanel.svelte — the unified game-wide chat surface.

	Layout: the panel fills the column the page gives it (docs/style/layout-widths.md
	"Layout widths"). On a phone that column is one pane among three, shown when
	its tab is chosen; from two columns up it is docked on the right. The page
	owns which, and says whether the pane is on screen through `visible`. The
	keyboard only appears when the user taps the input box, never on arrival
	(matches Discord/Slack/iMessage).

	Two shapes of entry flow through the same feed:
	- Player message: author_id != null, system_code == null, severity 0.
	- System post:    author_id == null, system_code != null, severity > 0.
	  The Public Record sidebar's jump gestures key off system_code, not
	  severity — e.g. row.advanced is SEVERITY.BOUNDARY (100), while
	  scene.started and plan.prepared are SEVERITY.IMPORTANT (75).
	  Severity only drives the "Hide edits" filter threshold.

	The parent owns the feed window (via `feed`, a #lib/chatFeed.ChatFeedContext
	— see adr/CHAT_OVERHAUL_PLAN.md Phase 2) and keeps it in sync over WS; this
	component renders it, drives pagination/read-marker/history-mode against
	it, and POSTs new player messages.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/jumpPulse.css';
	import '#lib/components/shared/inlineText.css';
	import { onMount, onDestroy, tick, untrack, type ComponentProps } from 'svelte';
	import type { Asset, ChatPost, Plan, PlanType, Player, Scene, ScenePeerView } from '#lib/api/index.js';
	import { Attempt } from '#lib/attempt.svelte.js';
	import { parseAssetRefs, renderLogBody } from '#lib/logMarkup.js';
	import { useAssetPeekLayer } from '#lib/assetPeek.svelte.js';
	import { logPeek } from '#lib/logPeek.svelte.js';
	import { scrollBehavior } from '#lib/reducedMotion.js';
	import { SEVERITY } from '#lib/severity.js';
	import {
		type ChatFeedContext,
		type FeedItem,
		buildFeedItems,
		countUnread,
		hasUnreadMention,
		isNearBottom,
		fetchOlderPage,
		filledIn,
		reportReadMarker,
		holdOwnPost,
		postsToDraw,
		withoutHeld,
		returnToNow,
		rewindMarkerTo,
		rowPostID,
	} from '#lib/chatFeed.js';
	import { rollLine } from '#lib/rollLine.js';
	import type { RollsSeen } from '#lib/rollsSeen.svelte.js';
	import { orphanClaimLines } from '#lib/prologueClaim.js';
	import { useChatOutbox } from '#lib/chatOutboxState.svelte.js';
	import { shownText as shownTextOf } from '#lib/chatText.js';
	import { useChatFolds } from '#lib/chatFoldState.svelte.js';
	import { useChatEdit } from '#lib/chatEditState.svelte.js';
	import { drawOrder, standInPost, unsentRows } from '#lib/chatUnsent.js';
	import { unreadDividerAria, unreadDividerLabel } from '#lib/chatView.js';
	import { recentlyNamed } from '#lib/chatMentions.js';
	import { useChatBox } from '#lib/chatBoxState.svelte.js';
	import FeedDivider from '#lib/components/chat/FeedDivider.svelte';
	import Composer from '#lib/components/chat/Composer.svelte';
	import SpeakerPicker from '#lib/components/chat/SpeakerPicker.svelte';
	import UnsentSheet from '#lib/components/chat/UnsentSheet.svelte';
	import ChatHeader from '#lib/components/chat/ChatHeader.svelte';
	import ChatMessage from '#lib/components/chat/ChatMessage.svelte';
	import PostSheet from '#lib/components/chat/PostSheet.svelte';
	import LogEntry from '#lib/components/chat/LogEntry.svelte';
	import FeedSpan from '#lib/components/chat/FeedSpan.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	// System-log bodies carry a tiny server-written markup subset — **asset
	// names** and @@id|player names@@ — parsed in #lib/logMarkup (which also
	// documents the escaping order and why each delimiter is doubled). Player
	// chat messages do NOT pass through it; their asterisks show verbatim.
	// Bound here to the roster so the template can call it with the post,
	// and so `players` is read during render and stays reactive. A name the post
	// can place opens its asset's card (the feed's `use:logPeek`).
	function renderBody(post: ChatPost): string {
		return renderLogBody(post.body, players, {
			refs: parseAssetRefs(post.system_data),
			// No layer to draw a card in, no press (as <AssetName> has it).
			known: (id) => peekLayer != null && assetIDs.has(id),
		});
	}

	interface Props {
		gameID: string | number;
		/** Owns the post window, live/history mode, and cursors — see
		 *  #lib/chatFeed. A stable object; its fields are reactive getters
		 *  backed by the page's own $state. */
		feed: ChatFeedContext;
		players: Player[];
		currentPlayerID: number | null;
		/** The window the game is in now (#lib/chatEdit `chatWindowOf`): a message written in it can
		 *  still be edited or deleted. */
		chatWindow: number;
		typingLabel: string;
		/**
		 * Active scene + present peer rows from the server, or null if no
		 * scene is in progress. Used to populate the persona picker so the
		 * caller sees only assets they are allowed to speak as.
		 */
		activeScene?: Scene | null;
		activeScenePeers?: ScenePeerView[];
		/** Full asset list — used to look up names for the persona picker. */
		assets?: Asset[];
		/**
		 * The table's plans. A plan's header row in the feed shows who prepared it
		 * (their shape) and, for war, wears war's mark; both come from here, by the
		 * plan id the span carries. Without it the header still names the plan and
		 * its status, from the posts.
		 */
		plans?: Plan[];
		/** Which rolls' dice this player has seen (#lib/rollsSeen): a roll's line keeps its result back
		 *  until then. Without it, a roll's line is drawn as any other. */
		rollsSeen?: Pick<RollsSeen, 'state' | 'ask'>;
		/** Opens a roll's sheet. */
		openRoll?: (rollID: number) => void;
		/** A roll's dice are falling on this page: draw nothing of other people's after this post. */
		holdAfter?: number | null;
		/** The reader is going to a line that was being held. */
		onReleaseHold?: () => void;
		/**
		 * Jump request from the Public Record. When this changes to a non-null
		 * value, the panel scrolls to the post with the given ID. The `key`
		 * field disambiguates repeated requests for the same post so the effect
		 * re-runs. By the time this fires, the caller (+page.svelte) has already
		 * ensured the post is loaded into `feed` — resolving the anchor and
		 * entering history mode if it wasn't in the live window — and, on a
		 * phone, switched to this pane.
		 */
		jumpRequest?: { postID: number; key: number } | null;
		/**
		 * The play area's "Reply in chat" or "Claim a character" (DECISIONS, "Who the scene waits
		 * on"); `key` changes with each press. A claim opens the speaker list.
		 */
		composeRequest?: { claim: boolean; key: number } | null;
		/**
		 * Whether this pane is on screen. A phone shows one pane at a time, so
		 * the others are laid out but hidden; the chat must not count messages as
		 * seen, or land on the unread divider, until the reader can see it.
		 */
		visible?: boolean;
		/** Start the header with the pane's name (from three columns up, where no
		 *  tab names it). */
		showName?: boolean;
		/** The Tones row in the header (it wears the count) opens the Tones sheet, which the page owns. */
		tonesSetCount?: number;
		/** A tone changed since the player had the Tones sheet open: the blue dot on
		 *  the row's label (ruled 2026-12-04). Only this row wears it; the Chat
		 *  tab's and column name's dots stay for messages. It says "something
		 *  changed", never who or what: tones are anonymous. */
		tonesNew?: boolean;
		onOpenTones?: () => void;
	}

	let {
		gameID,
		feed,
		players,
		currentPlayerID,
		chatWindow,
		typingLabel,
		activeScene = null,
		activeScenePeers = [],
		assets = [],
		plans = [],
		rollsSeen,
		openRoll,
		holdAfter = null,
		onReleaseHold,
		jumpRequest = null,
		composeRequest = null,
		visible = true,
		showName = false,
		tonesSetCount = 0,
		tonesNew = false,
		onOpenTones = () => {},
	}: Props = $props();

	// While a roll's dice fall on this page, the lines after its own wait (lib/rollSheet `chatAfter`).
	// This decides it for the whole panel: folds, dividers, counts and what is read all go by these two.
	// A history window is left as it is.
	const heldAfter = $derived(feed.mode === 'live' ? holdAfter : null);
	const posts = $derived(withoutHeld(feed.posts, heldAfter, currentPlayerID));

	const peekLayer = useAssetPeekLayer();
	// Which assets the table holds. The ids are joined first so that an edit to an asset,
	// which changes none of them, does not draw every log line again.
	const assetIDList = $derived(assets.map((a) => a.id).join());
	const assetIDs = $derived(new Set(assetIDList.split(',').map(Number)));

	// ── The box and who speaks ───────────────────────────────────────────────
	// What is in the message box and who says it are lib/chatBoxState's. chat/SpeakerPicker and
	// chat/Composer draw it; the rest here that changes the words calls it.
	let error = $state('');
	const box = useChatBox({
		gameID: () => gameID,
		currentPlayerID: () => currentPlayerID,
		players: () => players,
		assets: () => assets,
		activeScene: () => activeScene,
		activeScenePeers: () => activeScenePeers,
		allPosts: () => [...posts, ...feed.ownPosts],
		outbox: () => outbox,
		showSent: (id) => showSent(id),
		onError: (message) => (error = message),
	});

	let pickerOpen = $state(false);

	// The keyboard opens only when the box is tapped (docs/style/components/chat-feed.md), so the box
	// is focused only where a mouse means there is none to raise: there the chat is often already on
	// screen, and the button would otherwise do nothing.
	$effect(() => {
		const request = composeRequest;
		if (request == null) return;
		untrack(() => {
			if (request.claim) pickerOpen = true;
			else if (window.matchMedia('(pointer: fine)').matches) composer?.focus();
		});
	});

	// ── Visibility ─────────────────────────────────────────────────────────────
	// Hiding the pane (choosing another tab) sends a read-marker report that was
	// already scheduled, so what the reader had just seen isn't lost to the 2s
	// debounce. It sends ONLY that: leaving the pane never marks anything read by
	// itself — see "Read-marker reporting" below. Starting hidden reports nothing:
	// messages stay unread until seen.
	let wasVisible = untrack(() => visible);
	$effect(() => {
		const now = visible;
		untrack(() => {
			if (wasVisible && !now) {
				flushReadReport();
				// Leaving the pane ends a rewind's hold ("Unread from here"): coming back
				// is new reading.
				readHold = false;
			}
			wasVisible = now;
		});
	});

	// ── Unread state (server-side marker; adr/CHAT_OVERHAUL_PLAN.md Phase 1c/2a) ─
	// Both count every post, held ones too, as the tab's dot does.
	const unreadCount = $derived(countUnread(feed.posts, feed.lastReadPostID, currentPlayerID));
	// An unread post that pings me: the column name's dot is red, as the tab's is
	// (the page computes the tab's the same way).
	const unreadMention = $derived(hasUnreadMention(feed.posts, feed.lastReadPostID, currentPlayerID));

	// ── "Hide edits" switch (Phase 3) ──────────────────────────────────────────
	// Player messages (author_id != null) are always shown; the switch only
	// affects system posts, hiding everything below SEVERITY.DEFAULT: the Trace
	// tier, which is edits to existing text and no-op notices (model/severity.go).
	// Persisted account-wide (not per-game) in localStorage; defaults to hidden.
	// The key still says "bookkeeping", from when the switch did: renaming it
	// would turn every player's choice back to the default.
	const HIDE_EDITS_KEY = 'uneasy.chat.hideBookkeeping';
	function loadHideEdits(): boolean {
		if (typeof localStorage === 'undefined') return true;
		return localStorage.getItem(HIDE_EDITS_KEY) !== 'false';
	}
	let hideEdits = $state(loadHideEdits());
	function toggleHideEdits() {
		hideEdits = !hideEdits;
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(HIDE_EDITS_KEY, String(hideEdits));
		}
	}
	const severityThreshold = $derived(hideEdits ? SEVERITY.DEFAULT : SEVERITY.TRACE);

	// A post that is only a copy (`feed.ownPosts`) is not in the list the sheet and the edit work on: it has no
	// "⋯" and no long-press until the list holds it.
	const listIDs = $derived(new Set(posts.map((p) => p.id)));
	const visiblePosts = $derived(posts.filter((p) => p.author_id != null || p.severity >= severityThreshold));

	// The unread divider says how many are new ("4 new"). The count lives here
	// rather than on the tab: it is counted from the same frozen marker the divider
	// sits at, so the figure and the line agree even as the live marker moves.
	const unreadSinceDivider = $derived(countUnread(visiblePosts, feed.initialReadMarker, currentPlayerID));

	// A plan's header row names who prepared it and, for war, wears war's mark;
	// both come from the plan list, by the id the span carries. Null while the list
	// hasn't loaded (or the plan isn't in it): the header then falls back to what
	// the posts say.
	function planInfoFor(planID: number | null): { planType: PlanType | null; preparer: Player | null } {
		const plan = planID == null ? undefined : plans.find((p) => p.id === planID);
		if (!plan) return { planType: null, preparer: null };
		return { planType: plan.plan_type, preparer: players.find((p) => p.id === plan.preparer_id) ?? null };
	}

	// ── Your unsent messages (DECISIONS "Your own chat message, from the tap") ──
	// The queue holds them (lib/chatOutbox); here they are drawn, at the foot of the feed, as
	// stand-ins that are never in the list (lib/chatUnsent). The server's copy takes over from the
	// answer or the live message, whichever comes first, and is held beside the list until the list
	// has it (`holdOwnPost`).
	const outbox = useChatOutbox(
		() => (currentPlayerID == null ? null : { gameID: Number(gameID), playerID: currentPlayerID }),
		(post, answered) => {
			holdOwnPost(feed, post);
			if (answered && post.deleted_at) box.wordsBack(answered);
		},
	);
	// A list, or a live message the list took, settles each message whose request id it carries.
	$effect(() => {
		const have = [...posts, ...feed.ownPosts];
		untrack(() => outbox.seen(have));
	});
	// Never both the message and its post: a post can be drawn before the queue has been told.
	const unsent = $derived.by(() => {
		const have = new Set([...posts, ...feed.ownPosts].map((p) => p.request_id));
		return drawOrder(outbox.messages.filter((m) => !have.has(m.id)));
	});
	const standIns = $derived.by(() => {
		if (currentPlayerID == null) return [];
		const after = postsToDraw(feed).at(-1)?.created_at ?? null;
		return unsent.map((m) => standInPost(m, { gameID: Number(gameID), playerID: currentPlayerID, after }));
	});
	const unsentByStandIn = $derived(new Map(standIns.map((p, i) => [p.id, unsent[i]])));
	const rows = $derived(unsentRows(unsent));
	// A row ends its speaker's run: the message under it says who again.
	const afterRow = $derived(new Set(unsent.slice(1).flatMap((m, i) => (rows.has(unsent[i].id) ? [m.id] : []))));
	// What a new row or a settled message changes, for the feed to follow.
	const unsentShape = $derived(unsent.map((m) => `${m.id}:${m.state}`).join());

	// Render list: day dividers + the "New messages" divider (Phase 2a).
	// `feed.initialReadMarker` is a snapshot taken when the window was last
	// (re)loaded from scratch, so the divider holds still while the live
	// marker (`feed.lastReadPostID`) advances underneath it.
	// What the feed draws is the list and, last, the poster's own post the list lacks (ADR-010). Only the
	// drawing sees it: what counts as read, as new, or as the newest seen is the list's.
	const drawnPosts = $derived(
		withoutHeld(postsToDraw(feed), heldAfter, currentPlayerID).filter(
			(p) => p.author_id != null || p.severity >= severityThreshold,
		),
	);
	// The unsent are drawn in the live window only; while history is up they sit above the box.
	const shownUnsent = $derived(feed.mode === 'live' ? standIns : []);
	const feedItems = $derived(
		buildFeedItems([...drawnPosts, ...shownUnsent], {
			unreadAfterID: feed.initialReadMarker,
			currentPlayerID,
			moreAfter: feed.hasMoreAfter,
		}),
	);
	// Above the box in history: the unsent, and one sent from there that no list has yet.
	const aboveBox = $derived.by<FeedItem[]>(() => {
		if (feed.mode !== 'history') return [];
		const held = new Set(posts.map((p) => p.id));
		return [...feed.ownPosts.filter((p) => !held.has(p.id)), ...standIns].map((post) => ({
			kind: 'post',
			key: `post-${post.id}`,
			post,
			continuesRun: false,
			continuesSpeaker: false,
		}));
	});
	let aboveBoxEl = $state<HTMLElement | null>(null);
	$effect(() => {
		void aboveBox.length;
		void unsentShape;
		void tick().then(() => aboveBoxEl?.scrollTo({ top: aboveBoxEl.scrollHeight }));
	});

	// ── Rolls ──────────────────────────────────────────────────────────────────
	// The rolls the feed draws, folded ones included, so the store can ask about one no list has named (a
	// new roll, older history).
	const drawnRolls = $derived(rollsSeen ? drawnPosts.flatMap((p) => rollLine(p, plans)?.rollID ?? []) : []);
	$effect(() => {
		const ids = drawnRolls;
		untrack(() => rollsSeen?.ask(ids));
	});
	// A roll's line can change height long after it was drawn: its words change once the dice are seen, and
	// with a long name the kept-back words wrap where the result doesn't. A reader at the foot is kept there,
	// as for a new post, and one scrolled up is held in place, as for posts filled in above them.
	const rollShape = $derived(drawnRolls.map((id) => `${id}:${rollsSeen?.state(id)}`).join());

	// What is folded and open: scene and plan spans, and Prologue claims (lib/chatFoldState).
	const {
		isSceneLive,
		isSceneExpanded,
		toggleSceneExpanded,
		isPlanExpanded,
		togglePlanExpanded,
		openClaims,
		toggleClaim,
		reveal,
		showSent,
	} = useChatFolds({
		activeScene: () => activeScene,
		items: () => feedItems,
		allPosts: () => [...posts, ...feed.ownPosts],
	});

	// ── Scroll behavior (Phase 2c) ─────────────────────────────────────────────
	// Auto-follow the tail only while the reader is at (or returns to) the
	// bottom; otherwise leave their position alone and surface a "↓ N new"
	// pill instead of yanking them down mid-read.
	let feedEl = $state<HTMLElement | null>(null);
	const NEAR_BOTTOM_PX = 150;
	let stickToBottom = $state(true);
	// The newest post the reader has really had on screen: its foot was inside the feed
	// when they looked, wherever they have scrolled since. One value for everything that
	// asks "has this been seen?": the read marker is reported up to it (never to the newest
	// post, which may be below the fold), the "N new below" chip counts what is newer, and
	// the feed follows the tail only while nothing is newer. See noteSeen.
	let seenUpTo = $state(0);
	// The newest post when the feed first landed on the unread divider. The run up to it is
	// the backlog the divider already counts ("4 new"); the chip is for what arrives after.
	let backlogEnd = $state(0);
	const pendingNewCount = $derived(
		visiblePosts.filter((p) => !p.deleted_at && p.id > Math.max(seenUpTo, backlogEnd)).length,
	);

	/** Moves `seenUpTo` on to the newest post whose every older post has had its foot on screen.
	 *  A post nobody can see drawn (a hidden edit, one inside a collapsed group) neither
	 *  blocks that nor counts as unseen: it is seen when the post drawn before it is. A post
	 *  taller than the feed counts once its foot is reached. A pane that is not shown is still
	 *  laid out (ShellColumn hides it with `visibility`), so posts the feed follows there count
	 *  as seen, as they did before; only a feed with no box at all (no height) is skipped. */
	function noteSeen() {
		if (!feedEl || feedEl.clientHeight === 0) return;
		const foot = feedEl.getBoundingClientRect().bottom + 1;
		// By id, not by the order in the page: a plan's header is drawn above the posts it
		// folds in, though its own post is newer than them.
		let firstUnseen = Infinity;
		for (const el of feedEl.querySelectorAll('[data-post-id]')) {
			const id = Number(el.getAttribute('data-post-id'));
			if (id > seenUpTo && id < firstUnseen && el.getBoundingClientRect().bottom > foot) firstUnseen = id;
		}
		for (let i = posts.length - 1; i >= 0; i--) {
			if (posts[i].id < firstUnseen) {
				seenUpTo = Math.max(seenUpTo, posts[i].id);
				return;
			}
		}
	}
	/** A post is drawn that the reader has not had on screen. */
	function unseenBelow(): boolean {
		return (visiblePosts[visiblePosts.length - 1]?.id ?? 0) > seenUpTo;
	}
	function nearFoot(): boolean {
		return !!feedEl && isNearBottom(feedEl.scrollTop, feedEl.scrollHeight, feedEl.clientHeight, NEAR_BOTTOM_PX);
	}

	// Lines released from a roll's hold have not been on screen, whatever was read below them.
	let heldWas: number | null = null;
	$effect.pre(() => {
		const now = heldAfter;
		if (heldWas != null && now == null)
			seenUpTo = Math.min(
				untrack(() => seenUpTo),
				heldWas,
			);
		heldWas = now;
	});

	// Every scroll the APP makes goes through here: following the tail as a post
	// arrives, landing on the divider, restoring the place after older posts load, a
	// send. It moves the read hold's reference point by what it scrolled (see
	// holdReadReports), so only a scroll the READER makes can carry them past it.
	function setFeedScrollTop(top: number) {
		if (!feedEl) return;
		const before = feedEl.scrollTop;
		feedEl.scrollTop = top;
		holdScrollTop += feedEl.scrollTop - before;
	}

	// Posts went in above what the reader is on (an older page, a gap filled) and pushed it `moved` px:
	// the feed follows by as much. Not a scroll of the reader's, so `lastScrollTop` goes with it, or
	// `onScroll` would take them to be heading for the foot and carry them there. `scrollTop` is not
	// written where nothing moved: a write ends a smooth scroll, and a phone's momentum.
	function holdPlace(moved: number) {
		if (!feedEl) return;
		if (Math.abs(moved) >= 1) {
			const before = feedEl.scrollTop;
			setFeedScrollTop(before + moved);
			lastScrollTop += feedEl.scrollTop - before;
		}
		// A jump under way is scrolled to again, written or not: a write ends its smooth scroll, and
		// posts that went in above its target have moved it.
		if (jumpSettling && jumpTarget != null) {
			const target = feedEl.querySelector(`[data-post-id="${rowPostID(feedItems, jumpTarget)}"]`);
			target?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
			startJumpSettle();
		}
	}

	function scrollToBottomNow() {
		const jumping = jumpSettling;
		// The jump is over: an older page that lands now must not scroll back to its
		// post (the settling itself ends on `scrollend`, or its timer where there is none).
		jumpTarget = null;
		stickToBottom = true;
		void tick().then(async () => {
			if (!feedEl) return;
			if (jumping) {
				// A jump's smooth scroll is still running. Chrome lets it take one more
				// step after a write made in the same frame as the one that cancels it, so
				// Return to now, tapped early in a jump, stopped 78, 26 or 11px short
				// (the animation's last step, less the later the tap). The same
				// frame-late write ends up at the foot: measured on a bare scroller too.
				feedEl.scrollTo({ top: feedEl.scrollTop, behavior: 'instant' });
				await new Promise((r) => requestAnimationFrame(r));
				if (!feedEl) return;
			}
			setFeedScrollTop(feedEl.scrollHeight);
			// A feed that already fits whole has nowhere to scroll: the write changes nothing, no
			// scroll event follows, and nothing else would say what is on screen. The read hold
			// still decides whether it is reported (scheduleReadReport).
			noteSeen();
			scheduleReadReport();
		});
	}

	// A failed fetch leaves the history window as it was, and says so under it.
	const toNow = new Attempt(
		async () => {
			if (await returnToNow(feed)) scrollToBottomNow();
		},
		'Could not return to now.',
		'action',
	);
	// The oldest post held when loading the ones before it last failed. Nothing
	// says so: the next scroll near the top asks again. A reader already at the
	// very top has no scroll left to make, so the feed offers a button there while
	// that post is still the oldest one.
	let olderFailedAt = $state<number | null>(null);

	async function loadOlder() {
		// One at a time: a second call would return at once and be read as a success.
		if (!feedEl || feed.loadingOlder) return;
		// A post near the top of the feed: older posts go in above it, and how far IT
		// moves is how far to shift the reader. The feed's whole height would also count a
		// live post arriving at the foot, or a group opening below, while the page was out.
		// The second one, not the first: the first may lose its byline when the page
		// brings an earlier post of the same speaker, which shortens it, and everything
		// under it moves with that.
		// Nor a claim's line at the very top whose first line this page may bring: it then goes into the
		// claim's shut row.
		const folding = orphanClaimLines(drawnPosts);
		const shown = [...feedEl.querySelectorAll('[data-post-id]')].filter(
			(el) => !folding.has(Number(el.getAttribute('data-post-id'))),
		);
		const anchor = (shown[1] ?? shown[0])?.getAttribute('data-post-id') ?? null;
		const anchorOffset = () => {
			const el = anchor == null ? null : feedEl?.querySelector(`[data-post-id="${anchor}"]`);
			if (!feedEl || !el) return null;
			return el.getBoundingClientRect().top - feedEl.getBoundingClientRect().top + feedEl.scrollTop;
		};
		const oldAnchorOffset = anchorOffset();
		const oldScrollHeight = feedEl.scrollHeight;
		const oldest = feed.posts[0]?.id ?? null;
		try {
			// False: nothing was added, so there is no place to hold. A jump may have
			// replaced the window meanwhile, and scrolled it where it wants.
			if (!(await fetchOlderPage(feed))) return;
		} catch {
			// Quiet: a scroll, or the button above, asks again.
			olderFailedAt = oldest;
			return;
		}
		await tick();
		// Held from where the reader is NOW: they may have scrolled on, or a jump to a
		// post already loaded may have taken them elsewhere, while the page was out.
		if (!feedEl) return;
		const newAnchorOffset = anchorOffset();
		const moved =
			oldAnchorOffset != null && newAnchorOffset != null
				? newAnchorOffset - oldAnchorOffset
				: feedEl.scrollHeight - oldScrollHeight;
		holdPlace(moved);
	}

	// One-shot: on the first render where the panel is actually visible and
	// measurable, land on the "New messages" divider (a quarter down from the
	// top) if there's unread content, else the bottom. Every render after
	// that just follows stickToBottom.
	//
	// `didInitialScroll` is deliberately NOT $state. It is read and written only
	// here, and as state, writing it re-ran this very effect before the landing
	// below had happened: that second run still saw stickToBottom === true and
	// queued a scroll to the bottom, which ran after the landing and undid it. A
	// reader with a long unread run then always arrived at the bottom, where the
	// read marker moved two seconds later: the new messages cleared without ever
	// having been on screen.
	let didInitialScroll = false;
	$effect(() => {
		void posts.length;
		void unsentShape;
		void rollShape;
		if (!feedEl) return;
		if (!didInitialScroll) {
			if (!visible || posts.length === 0) return;
			didInitialScroll = true;
			void tick().then(() => {
				if (!feedEl) return;
				const divider = feedEl.querySelector('[data-feed-unread-divider]') as HTMLElement | null;
				if (divider) {
					setFeedScrollTop(Math.max(0, divider.offsetTop - feedEl.clientHeight * 0.25));
					stickToBottom = false;
					backlogEnd = posts[posts.length - 1]?.id ?? 0;
				} else {
					setFeedScrollTop(feedEl.scrollHeight);
					stickToBottom = true;
				}
				// Nothing may scroll (a feed that fits whole), so no scroll event will say what is on screen.
				noteSeen();
			});
			return;
		}
		// Read untracked: this follows posts, and must not run again because following
		// resumed (the jump settling), which would scroll a reader who has stayed put.
		const follow = untrack(() => stickToBottom);
		void tick().then(() => {
			if (!feedEl) return;
			if (follow) setFeedScrollTop(feedEl.scrollHeight);
			// A post can arrive on screen with nothing scrolling (a feed with room below, or one
			// folded into a scene's line), so it is looked for here, not only when the reader scrolls.
			noteSeen();
			scheduleReadReport();
		});
	});

	// Posts filled in among the ones drawn (a catch-up reaching a gap, lib/chatFeed `filledIn`), or a
	// roll's line changing height, would move what a scrolled-up reader is on, since the feed turns the
	// browser's own anchoring off: the post at the top of their view is held where it was. By its foot,
	// which stays put if the post filled in above takes its byline. And where that post is the roll's line
	// itself, its button and everything under it stay still, and only its own words move. A reader following
	// the tail stays at the foot instead. A jump under way is left alone by a roll's line: a write and a
	// second scroll can stop it short.
	let drawnBefore: ChatPost[] = [];
	let rollShapeBefore = '';
	$effect.pre(() => {
		const now = posts;
		const shape = rollShape;
		const before = drawnBefore;
		const turned = now === before && shape !== rollShapeBefore && !jumpSettling;
		drawnBefore = now;
		rollShapeBefore = shape;
		if (!feedEl || untrack(() => stickToBottom) || !(turned || filledIn(before, now))) return;
		const top = feedEl.getBoundingClientRect().top;
		const held = [...feedEl.querySelectorAll('[data-post-id]')].find((el) => el.getBoundingClientRect().bottom > top);
		if (!held) return;
		const id = held.getAttribute('data-post-id');
		const was = held.getBoundingClientRect().bottom;
		void tick().then(() => {
			const el = feedEl?.querySelector(`[data-post-id="${id}"]`);
			if (!feedEl || !el) return;
			holdPlace(el.getBoundingClientRect().bottom - was);
		});
	});

	// While a jump from the Public Record is still scrolling, the reader is not
	// following the tail, though the first stretch of a jump from the foot is still
	// "near the bottom" and would say so: a post arriving as it scrolls would carry the
	// feed to the foot and cancel it. `scrollend` ends it, or a timer where the jump had
	// nowhere to scroll (the post was already in view) and no `scrollend` comes.
	let jumpSettling = false;
	// The post the jump is taking the reader to, until it has settled.
	let jumpTarget: number | null = null;
	let jumpSettleTimer: ReturnType<typeof setTimeout> | null = null;
	const JUMP_SETTLE_MS = 1200;
	function startJumpSettle() {
		jumpSettling = true;
		if (jumpSettleTimer) clearTimeout(jumpSettleTimer);
		jumpSettleTimer = setTimeout(endJumpSettle, JUMP_SETTLE_MS);
	}
	function endJumpSettle() {
		if (!jumpSettling) return;
		jumpSettling = false;
		jumpTarget = null;
		if (jumpSettleTimer) clearTimeout(jumpSettleTimer);
		jumpSettleTimer = null;
		// Nothing scrolls here: the reader is where the jump, or their own hand, left them.
		// Near the foot with every post seen they follow from the next post on; near it with
		// one below the fold that they have not, they do not: the "N new below" chip says so,
		// and the read marker stops at what they saw (see noteReaderPlace).
		noteReaderPlace();
		scheduleReadReport();
	}
	onDestroy(() => {
		if (jumpSettleTimer) clearTimeout(jumpSettleTimer);
	});

	/** Whether the reader is following the tail: at the foot, with nothing below that they have not seen. */
	function noteReaderPlace() {
		stickToBottom = nearFoot() && !unseenBelow();
	}

	let lastScrollTop = 0;
	function onScroll() {
		if (!feedEl) return;
		const towardFoot = feedEl.scrollTop > lastScrollTop;
		lastScrollTop = feedEl.scrollTop;
		noteSeen();
		if (!jumpSettling) {
			// The reader has scrolled towards the foot and come within reach of it, with a post
			// below that they have not seen: carry the feed to the foot, so that post is on screen
			// when it is marked read. Only a scroll towards the foot does: a nudge away from it
			// (after a jump settled near the foot) must not pull the reader back down.
			if (towardFoot && nearFoot() && unseenBelow()) {
				setFeedScrollTop(feedEl.scrollHeight);
				noteSeen();
			}
			noteReaderPlace();
		}
		// A reader who has scrolled well away from where "Unread from here" left them
		// is reading again: the hold ends (see holdReadReports).
		if (readHold && Math.abs(feedEl.scrollTop - holdScrollTop) > HOLD_RELEASE_PX) readHold = false;
		if (feedEl.scrollTop < 100 && feed.hasMoreBefore && !feed.loadingOlder) {
			void loadOlder();
		}
		scheduleReadReport();
	}

	// ── Read-marker reporting (Phase 2d) ───────────────────────────────────────
	// Mark read when the panel is visible, the tab/window is visible, and the
	// reader is scrolled near the bottom — debounced so a burst of arrivals
	// doesn't fire a request per post — up to the newest post they have had on
	// screen (`seenUpTo`), which near the bottom is not always the newest post:
	// one can wait below the fold. Conservative by design: reading halfway
	// through a long unread run then leaving keeps the marker at the old
	// position (see #lib/chatFeed's reportReadMarker for the history-mode
	// guard — this never advances the marker while browsing a jumped-to
	// window that may be discontiguous with the true unread span).
	//
	// A report covers only what was seen when it was SCHEDULED: scheduling
	// is the one place the guards above are checked, so `readReportUpTo` is the
	// newest post the reader had on screen at that moment. Later arrivals reschedule
	// (and raise it) only while the guards still hold. Leaving early (a tab
	// switch, navigating away) flushes a report that is already pending and does
	// nothing otherwise: it never reports the newest post just because the pane
	// went away, which would mark an unread run as read for a reader who was
	// parked at the divider and never reached the bottom.
	//
	// A rewind ("Unread from here") puts the marker back on purpose, and this would
	// otherwise move it straight forward again, the message being on screen at the
	// bottom. So a rewind HOLDS reports: none is scheduled until new reading happens.
	// Three signals count, and only these:
	//   - the READER scrolls more than HOLD_RELEASE_PX from where they were (onScroll);
	//     a scroll the app makes itself (the feed following a new post, a send, loading
	//     older posts) moves that reference point by the same amount, so it never counts;
	//   - the reader jumps to a post from the Public Record (the jump effect below);
	//   - the pane is left (the `visible` prop, in the visibility effect above).
	// Not a timer: how long they take to look doesn't matter. A new post, or a send,
	// is not reading. Hold, not forever: scrolling on to the bottom is new reading,
	// and marks it read as any reading does.
	const HOLD_RELEASE_PX = 120;
	let readHold = false;
	let holdScrollTop = 0;
	function holdReadReports() {
		readHold = true;
		holdScrollTop = feedEl?.scrollTop ?? 0;
		if (readReportTimer) clearTimeout(readReportTimer);
		readReportTimer = null;
	}
	let readReportTimer: ReturnType<typeof setTimeout> | null = null;
	let readReportUpTo = 0;
	function scheduleReadReport() {
		if (readHold) return;
		if (feed.mode !== 'live' || !visible) return;
		if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
		if (!nearFoot()) return;
		if (readReportTimer) clearTimeout(readReportTimer);
		// Your own message can be read below lines still held, which have not been.
		readReportUpTo = heldAfter == null ? seenUpTo : Math.min(seenUpTo, heldAfter);
		readReportTimer = setTimeout(() => {
			readReportTimer = null;
			void reportReadMarker(feed, readReportUpTo);
		}, 2000);
	}
	function flushReadReport() {
		if (!readReportTimer) return;
		clearTimeout(readReportTimer);
		readReportTimer = null;
		void reportReadMarker(feed, readReportUpTo);
	}

	$effect(() => {
		void posts.length;
		void visible;
		scheduleReadReport();
	});

	onMount(() => {
		const onVisibility = () => scheduleReadReport();
		document.addEventListener('visibilitychange', onVisibility);
		return () => document.removeEventListener('visibilitychange', onVisibility);
	});

	onDestroy(() => {
		flushReadReport();
	});

	// ── Jump-to-anchor (from the Public Record) ───────────────────────────────
	// By the time a jumpRequest arrives, +page.svelte has already resolved the
	// anchor and (if needed) loaded it into `feed` via history mode — this
	// effect only scrolls the post into view.
	$effect(() => {
		if (!jumpRequest) return;
		const targetID = jumpRequest.postID;
		untrack(() => {
			if (heldAfter != null && targetID > heldAfter) onReleaseHold?.();
			// A jump from the Public Record is the reader going somewhere: new reading.
			readHold = false;
			// It replaced the window, or at least got through: an older failure to
			// return is no longer news.
			toNow.error = '';
			// The reader is leaving the tail: a post arriving as the jump scrolls must not
			// carry the feed back to it. Once the scroll has settled, where it ended says if
			// they are near the bottom after all.
			stickToBottom = false;
			startJumpSettle();
			jumpTarget = targetID;
			// A collapsed scene/plan container hides its inner posts entirely
			// (not just visually) — expand them first so the target actually
			// exists in the DOM by the time we query for it below.
			reveal(targetID);
		});
		void tick().then(() => {
			if (!feedEl) return;
			// A post inside a Prologue claim is that claim's row: the jump leaves it shut.
			const el = feedEl.querySelector(`[data-post-id="${rowPostID(feedItems, targetID)}"]`) as HTMLElement | null;
			if (!el) return;
			// The jump still takes the reader there under reduced motion — it
			// just arrives instead of travelling (lib/reducedMotion.ts). The
			// flash below is guarded in shared/jumpPulse.css.
			el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
			// Brief accent pulse so the user sees where they landed. Class
			// is removed after the animation so a re-jump triggers it again.
			el.classList.remove('jump-pulse');
			void el.offsetWidth; // force reflow so the class re-application animates
			el.classList.add('jump-pulse');
			setTimeout(() => el.classList.remove('jump-pulse'), 800);
		});
	});

	// ── Compose box ───────────────────────────────────────────────────────────
	let composer = $state<ReturnType<typeof Composer> | null>(null);
	// What the "#" list shows first under the scene: the assets named lately.
	const recentNamed = $derived(recentlyNamed([...posts, ...feed.ownPosts]));
	// Sending your own message should always land you back at the tail, even if you'd scrolled up
	// to read history. From a history window that means "Return to now" too, not waited for.
	function goToSent() {
		if (feed.mode === 'history') void toNow.run();
		else scrollToBottomNow();
	}

	// ── A message that did not get through ────────────────────────────────────
	function sendAgain(id: string) {
		closeUnsentSheet();
		outbox.sendAgain(id);
		for (const m of outbox.messages) if (m.state === 'waiting') showSent(m.id);
		goToSent();
	}

	/** Back into the box (lib/chatBoxState's `putBack`). */
	function putBack(id: string) {
		closeUnsentSheet();
		const message = outbox.take(id);
		if (!message) return;
		box.putBack(message);
		if (window.matchMedia('(pointer: fine)').matches) composer?.focus();
	}

	let unsentSheetID = $state<string | null>(null);
	let askPutBack = $state(false);
	const unsentSheetMessage = $derived(unsent.find((m) => m.id === unsentSheetID && m.state !== 'waiting') ?? null);
	// It went, or is on its way again, while the sheet was open.
	$effect(() => {
		if (unsentSheetID != null && unsentSheetMessage == null) closeUnsentSheet();
	});
	const shownText = (post: ChatPost) => shownTextOf(post, players, assets);
	const unsentSheetText = $derived.by(() => {
		if (!unsentSheetMessage || currentPlayerID == null) return '';
		return shownText(
			standInPost(unsentSheetMessage, { gameID: Number(gameID), playerID: currentPlayerID, after: null }),
		);
	});

	function openUnsentSheet(id: string) {
		askPutBack = false;
		unsentSheetID = id;
	}
	function closeUnsentSheet() {
		unsentSheetID = null;
		askPutBack = false;
	}
	/** The row's Edit: asks first if the server may have it, as the sheet's Put back does. */
	function editUnsent(id: string) {
		if (!unsent.find((m) => m.id === id)?.maybeSaved) return putBack(id);
		askPutBack = true;
		unsentSheetID = id;
	}
	async function copyUnsent() {
		const text = unsentSheetText;
		closeUnsentSheet();
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			error = 'Could not copy the text.';
		}
	}
	function deleteUnsent() {
		const id = unsentSheetID;
		closeUnsentSheet();
		if (id != null) outbox.take(id);
	}

	// ↑ in an empty box starts an edit of your latest message (owner, 2026-12-05: how a
	// keyboard starts one), unless that one is deleted.
	function onArrowUp(e: KeyboardEvent) {
		if (
			box.words === '' &&
			edit.latestID != null &&
			// Your latest is then one the list does not have yet.
			!unsent.some((m) => m.state === 'waiting') &&
			!feed.ownPosts.some((p) => p.id > edit.latestID!) &&
			!posts.find((p) => p.id === edit.latestID)?.deleted_at &&
			!e.shiftKey &&
			!e.altKey &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.isComposing
		) {
			e.preventDefault();
			edit.start(edit.latestID);
		}
	}

	// ── Editing a message ─────────────────────────────────────────────────────
	// The edit is lib/chatEditState's: what is typed, the saved copy, Save and Cancel.
	const edit = useChatEdit({
		feed: () => feed,
		posts: () => posts,
		gameID: () => gameID,
		currentPlayerID: () => currentPlayerID,
		chatWindow: () => chatWindow,
		players: () => players,
		assets: () => assets,
		onStart: () => postSheet?.close(),
		showField: showEditField,
	});

	/** Bring the whole edit (field and its buttons) into view: a latest message sits at the
	 *  foot of the feed, and a phone's keyboard and message box leave little room, so the
	 *  focus alone can leave Save below the fold. */
	function showEditField() {
		const before = feedEl?.scrollTop ?? 0;
		feedEl?.querySelector('.message.editing')?.scrollIntoView({ block: 'nearest' });
		holdScrollTop += (feedEl?.scrollTop ?? 0) - before;
	}

	// ── A message's sheet ─────────────────────────────────────────────────────
	let postSheet = $state<ReturnType<typeof PostSheet> | null>(null);

	// "Unread from here" moves the marker back to just before the message. The
	// feed's own reading must not push it straight forward again while that message
	// is on screen, so a rewind HOLDS reports (see scheduleReadReport) until new
	// reading happens: the reader scrolls well away from where they were, or leaves
	// the pane. It is a rule about the reader, not a timer.
	async function unreadFromHere(postID: number) {
		holdReadReports();
		try {
			await rewindMarkerTo(feed, postID);
		} catch (e) {
			readHold = false;
			error = e instanceof Error ? e.message : 'Could not mark it unread.';
		}
	}

	// Timestamp diet (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S1): per-line times
	// are hidden until hover (pointer devices) or tap. One revealed row at a
	// time, so taps don't accrete clutter down the feed.
	let revealedTimeID = $state<number | null>(null);
	function toggleTimeReveal(id: number, row: HTMLElement) {
		revealedTimeID = revealedTimeID === id ? null : id;
		// The chip stands above its row, so on a row at the feed's top edge it would be cut
		// off and the tap would show nothing. A tap is deliberate: move the feed just enough.
		const chip = row.querySelector('.time-chip');
		if (revealedTimeID !== id || !chip || !feedEl) return;
		const cut = feedEl.getBoundingClientRect().top - chip.getBoundingClientRect().top;
		if (cut > 0) setFeedScrollTop(feedEl.scrollTop - cut);
	}
</script>

<!--
	The panel fills its column. The page wraps it in the Chat column and gives
	that column's name, tab and sheet; this renders only the feed, the header's
	two controls and the composer.
-->

<div class="panel">
	<ChatHeader
		{showName}
		marked={unsent.some((m) => m.state !== 'waiting') ? 'unsent' : unreadMention ? 'mention' : unreadCount > 0}
		{hideEdits}
		onToggleHideEdits={toggleHideEdits}
		{tonesSetCount}
		{tonesNew}
		{onOpenTones}
	/>

	<!-- A line, or a group of lines, that the app writes. -->
	{#snippet logEntry(item: ComponentProps<typeof LogEntry>['item'])}
		<LogEntry
			{item}
			{players}
			{assets}
			{plans}
			{currentPlayerID}
			{renderBody}
			{revealedTimeID}
			{toggleTimeReveal}
			{openClaims}
			{toggleClaim}
			{rollsSeen}
			{openRoll}
		/>
	{/snippet}

	<!--
		Recursive so a scene-group's inner items (Phase 4) render through the
		exact same day-divider/unread-divider/ranking-group/post logic as the
		top level — single chronology, just wrapped in a container. `inScene`
		is true only for items rendered inside a scene-group's body, and
		drives the in-character/table-talk message register (Phase 4d).
	-->
	{#snippet feedEntry(item: FeedItem, inScene: boolean)}
		{#if item.kind === 'day-divider'}
			<FeedDivider kind="day">{item.label}</FeedDivider>
		{:else if item.kind === 'unread-divider'}
			<FeedDivider kind="unread" data-feed-unread-divider aria-label={unreadDividerAria(unreadSinceDivider)}>
				{unreadDividerLabel(unreadSinceDivider)}
			</FeedDivider>
		{:else if item.kind === 'ranking-group' || item.kind === 'claim-group'}
			{@render logEntry(item)}
		{:else if item.kind === 'scene-group' || item.kind === 'plan-group'}
			<FeedSpan
				{item}
				{inScene}
				live={item.kind === 'scene-group' && isSceneLive(item)}
				isExpanded={item.kind === 'scene-group' ? isSceneExpanded(item) : isPlanExpanded(item)}
				planInfo={planInfoFor(item.planID)}
				onToggle={() => (item.kind === 'scene-group' ? toggleSceneExpanded(item) : togglePlanExpanded(item))}
				{players}
				{renderBody}
				{feedEntry}
			/>
		{:else}
			{@const post = item.post}
			{#if post.author_id == null && post.severity >= SEVERITY.BOUNDARY}
				<!-- A row beginning (and the other structural boundaries: rankings,
				     the Shake-Up's banners) is the deep gold weight of divider: the
				     game's own colour. The row number is already in the body text, so
				     the old filled number pill is gone. -->
				<FeedDivider kind="row" data-post-id={post.id} data-code={post.system_code}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					{@html renderBody(post)}
				</FeedDivider>
			{:else if post.author_id == null}
				{@render logEntry(item)}
			{:else}
				<ChatMessage
					{post}
					continuesSpeaker={item.continuesSpeaker}
					{inScene}
					mine={unsentByStandIn.get(post.id)}
					row={rows.get(unsentByStandIn.get(post.id)?.id ?? '')}
					followsRow={afterRow.has(unsentByStandIn.get(post.id)?.id ?? '')}
					listed={listIDs.has(post.id)}
					revealed={revealedTimeID === post.id}
					{edit}
					{players}
					{assets}
					{currentPlayerID}
					{activeScene}
					{activeScenePeers}
					recentIDs={recentNamed}
					{toggleTimeReveal}
					openSheet={(postID) => postSheet?.open(postID)}
					{openUnsentSheet}
					{sendAgain}
					{editUnsent}
				/>
			{/if}
		{/if}
	{/snippet}

	<div class="feed-wrap">
		<div class="feed" bind:this={feedEl} onscroll={onScroll} onscrollend={endJumpSettle} use:logPeek={peekLayer}>
			{#if feed.hasMoreBefore && olderFailedAt != null && olderFailedAt === posts[0]?.id}
				<div class="older-retry">
					<Chip compact onclick={() => void loadOlder()}>
						{feed.loadingOlder ? 'Loading…' : 'Load older messages'}
					</Chip>
				</div>
			{/if}
			{#if drawnPosts.length === 0 && shownUnsent.length === 0}
				<p class="empty">
					{posts.length === 0 && feed.ownPosts.length === 0
						? 'No messages yet. Say something.'
						: 'No events match the current filter.'}
				</p>
			{:else}
				{#each feedItems as item (item.key)}
					{@render feedEntry(item, false)}
				{/each}
			{/if}
		</div>

		<!-- A chip floating over the foot of the feed. Words only: the arrows that
		     used to lead these were typed characters, which each platform draws from
		     a different font. -->
		{#if feed.mode === 'history'}
			<div class="feed-jump">
				<Chip compact class="return-to-now" onclick={() => void toNow.run()}>
					{toNow.busy ? 'Loading…' : 'Return to now'}
				</Chip>
			</div>
		{:else if pendingNewCount > 0}
			<div class="feed-jump">
				<Chip compact class="new-pill" onclick={scrollToBottomNow}>{pendingNewCount} new below</Chip>
			</div>
		{/if}
	</div>

	<!-- An unsent message is never hidden: in a history window, which can't hold it, it is here. -->
	{#if aboveBox.length > 0}
		<div class="above-box" bind:this={aboveBoxEl}>
			{#each aboveBox as item (item.key)}
				{@render feedEntry(item, false)}
			{/each}
		</div>
	{/if}

	<!-- Said once however many messages are on their way, in place of who is writing. -->
	<div class="typing" aria-live="polite">{outbox.slow ? 'Sending…' : typingLabel}</div>

	{#if toNow.error}<ErrorText message={toNow.error} extra="error" />{/if}
	{#if error}<ErrorText message={error} extra="error" />{/if}

	<!-- Focus must survive a send, so you can fire off several messages in a
	     row the way you would in Discord. Two rules keep it there:
	     1. The textarea is never `disabled` — disabling a focused element
	        blurs it, and on mobile that blur closes the soft keyboard, which
	        a later programmatic .focus() can't reopen (it's past the user
	        gesture). A second Enter finds the box empty.
	     2. The Send and @ buttons swallow mousedown's default, so clicking them
	        never moves focus off the textarea — otherwise the button ends up
	        focused, then goes disabled as the box empties, and focus falls to <body>.
	     The keyboard still opens only when the box is tapped, never on arrival
	     (docs/style/components/chat-feed.md; the chat design ruling): nothing here focuses the box. -->
	<div class="compose">
		<SpeakerPicker {box} {players} {currentPlayerID} bind:open={pickerOpen} />
		<Composer
			bind:this={composer}
			{box}
			{recentNamed}
			{currentPlayerID}
			{players}
			{assets}
			{activeScene}
			{activeScenePeers}
			onSent={goToSent}
			{onArrowUp}
		/>
	</div>

	<PostSheet
		bind:this={postSheet}
		{feed}
		{posts}
		{currentPlayerID}
		{players}
		{assets}
		{edit}
		onDeleted={(post) => box.forgetKeyIfMade(post.body)}
		onUnread={unreadFromHere}
		onError={(message) => (error = message)}
	/>
	<UnsentSheet
		open={unsentSheetMessage != null}
		onClose={closeUnsentSheet}
		text={unsentSheetText}
		uncertain={unsentSheetMessage?.maybeSaved ?? false}
		{askPutBack}
		canSend={unsentSheetMessage?.state === 'stuck'}
		canPutBack={unsentSheetMessage?.editable ?? false}
		onSendAgain={() => unsentSheetID != null && sendAgain(unsentSheetID)}
		onPutBack={() => unsentSheetID != null && putBack(unsentSheetID)}
		onCopy={copyUnsent}
		onDelete={deleteUnsent}
	/>
</div>

<style>
	/* ── Panel ─────────────────────────────────────────────────── */

	/* Fills the Chat column. The column is drawn at phone width, so there is no
	   overlay, no strip and no scrim: the pane is either on screen or not. */
	.panel {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--color-bg);
		color: var(--color-text-secondary);
	}

	/* ── Feed ─────────────────────────────────────────────────────────────── */

	.feed-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.feed {
		position: relative;
		flex: 1;
		overflow-y: auto;
		/* loadOlder holds the reader's place itself when older posts go in above them.
		   Chrome would hold it too, so the shift would be made twice; Safari never
		   does, so it is made here, the same in every browser. */
		overflow-anchor: none;
		padding: var(--space-2) var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-height: 0;
	}

	.empty {
		color: var(--color-text-faint);
		text-align: center;
		margin-top: var(--space-5);
		font-size: var(--text-small);
	}

	/* The brief accent flash after a Public-Record jump lands here now lives in
	   shared/jumpPulse.css, which carries the reduced-motion guard for both of
	   its callers. */

	/* "N new below" / "Return to now": a chip pinned over the foot of the feed.
	   It is a control, so it is the house chip (raised fill, neutral border). Only
	   sheets cast shadows, so it has none; its solid fill is what keeps the lines
	   scrolling behind it from showing through. */
	.feed-jump {
		position: absolute;
		left: 50%;
		bottom: var(--space-3);
		transform: translateX(-50%);
		z-index: 5;
		white-space: nowrap;
	}

	/* "Load older messages", at the top of the feed after a load that failed. */
	.older-retry {
		display: flex;
		justify-content: center;
		flex-shrink: 0;
	}

	/* ── Typing + compose ─────────────────────────────────────────────────── */

	/* A history window can't hold an unsent message: a short list of its own above the box,
	   which scrolls so the history keeps most of the screen. */
	.above-box {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		max-height: 40%;
		overflow-y: auto;
		flex-shrink: 0;
		padding: var(--space-2) var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	/* A whole line's height, empty or not, so filling it moves nothing. */
	.typing {
		font-size: var(--text-label);
		color: var(--color-text-faint);
		line-height: 1.5;
		min-height: 1.5em;
		padding: 0 var(--space-4);
		flex-shrink: 0;
	}

	/* :global — the <p> is rendered by ErrorText, so a plainly-scoped
	   selector wouldn't reach it. Scoped by .panel, not loose. */
	.panel :global(.error) {
		padding: 0 var(--space-4);
		flex-shrink: 0;
	}

	/* The composer: "Speaking as" above the box when there is a choice of voice,
	   then the box and Send. */
	.compose {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-4);
		border-top: 1px solid var(--color-border);
		flex-shrink: 0;
	}
</style>
