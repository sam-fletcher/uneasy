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
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		claimScenePeer,
		editPlayerPost,
		type Asset,
		type ChatPost,
		type Plan,
		type PlanType,
		type Player,
		type Scene,
		type ScenePeerView,
	} from '#lib/api/index.js';
	import { claimablePeers, controlledPeers } from '#lib/controlledPeers.js';
	import { Attempt } from '#lib/attempt.svelte.js';
	import { parseAssetRefs, renderLogBody } from '#lib/logMarkup.js';
	import { pickedSpeaker, speakerFor, speakerMemory, startedWords } from '#lib/chatSpeaker.js';
	import { useAssetPeekLayer } from '#lib/assetPeek.svelte.js';
	import { logPeek } from '#lib/logPeek.svelte.js';
	import { playerColorByID } from '#lib/playerColor.js';
	import { scrollBehavior } from '#lib/reducedMotion.js';
	import { SEVERITY } from '#lib/severity.js';
	import {
		type ChatFeedContext,
		type FeedItem,
		type SceneGroupItem,
		type PlanGroupItem,
		buildFeedItems,
		countUnread,
		hasUnreadMention,
		isNearBottom,
		fetchOlderPage,
		filledIn,
		markForCode,
		assetTypeForLogPost,
		joinedPlayerID,
		reportReadMarker,
		holdOwnPost,
		postsToDraw,
		withoutHeld,
		replacePost,
		deleteOwnPost,
		returnToNow,
		rewindMarkerTo,
		parseSceneStartedData,
		sceneRecordLine,
		rowPostID,
	} from '#lib/chatFeed.js';
	import { pressSeeTheDice, rollLine } from '#lib/rollLine.js';
	import type { RollsSeen } from '#lib/rollsSeen.svelte.js';
	import { claimLineWords, claimNoteWords, orphanClaimLines, readClaim, type ClaimLine } from '#lib/prologueClaim.js';
	import {
		copyTextOf,
		editBaseOf,
		editChanged,
		editPicks,
		editWire,
		latestOwnID,
		messageRights,
		namesForEdit,
		type EditBase,
	} from '#lib/chatEdit.js';
	import { longPress } from '#lib/longPress.js';
	import { useChatOutbox } from '#lib/chatOutboxState.svelte.js';
	import { drawOrder, standInID, standInPost, unsentRows } from '#lib/chatUnsent.js';
	import {
		planHeaderName,
		planMarkFamily,
		resolutionStatus,
		unreadDividerAria,
		unreadDividerLabel,
	} from '#lib/chatView.js';
	import {
		applyPickedMentions,
		asVoice,
		composeAffix,
		mentionsPlayer,
		pickList,
		recentlyNamed,
		savedEdit,
		saysFrame,
		shiftPicks,
		trimmedWords,
		type PickedMention,
		type Voice,
	} from '#lib/chatMentions.js';
	import LogMark from '#lib/components/LogMark.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import FeedDivider from '#lib/components/chat/FeedDivider.svelte';
	import ComposerField from '#lib/components/chat/ComposerField.svelte';
	import MentionedText from '#lib/components/chat/MentionedText.svelte';
	import MessageSheet from '#lib/components/chat/MessageSheet.svelte';
	import UnsentRow from '#lib/components/chat/UnsentRow.svelte';
	import UnsentSheet from '#lib/components/chat/UnsentSheet.svelte';
	import VoiceToggle from '#lib/components/chat/VoiceToggle.svelte';
	import SpanHeader from '#lib/components/chat/SpanHeader.svelte';
	import ClaimRow from '#lib/components/chat/ClaimRow.svelte';
	import BarbuteMark from '#lib/components/shared/BarbuteMark.svelte';
	import DemandHandMark from '#lib/components/shared/DemandHandMark.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import FlagGlyph from '#lib/components/FlagGlyph.svelte';
	import SendGlyph from '#lib/components/SendGlyph.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import PaneName from '#lib/components/table/PaneName.svelte';
	import {
		SavedJson,
		readJson,
		readSaved,
		savedKey,
		useSavedText,
		useSavedTextOwner,
		writeSaved,
	} from '#lib/savedText.svelte.js';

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

	const playerName = (id: number | null) =>
		id == null ? '' : (players.find((p) => p.id === id)?.display_name ?? 'Unknown');
	const assetName = (id: number | null) => (id == null ? '' : (assets.find((a) => a.id === id)?.name ?? ''));

	// ── Persona picker ────────────────────────────────────────────────────────
	// Per the rules, players speak as characters only during a Scene. The set
	// of personae the current player may speak as right now:
	//   - Outside a scene: none — they simply speak as themselves.
	//   - During a scene: any peer in the scene whose controller_player_id ==
	//     self, plus their own main character when they are the focus player
	//     (the focus player's MC is implicitly present and never recorded as a
	//     scene_peer).
	// Plus a constant "self" option (posts with no character attribution),
	// labelled with the player's own name.

	type Persona = { kind: 'self'; label: string } | { kind: 'asset'; assetID: number; ownerID: number; label: string };

	const selfName = $derived(playerName(currentPlayerID) || 'You');

	// Only the focus player's main character is implicitly present in a
	// turn-scene; everyone else's MC appears in activeScenePeers if the focus
	// player added it. A plan-scene has no implicit-MC shortcut — the
	// preparer's main character is an explicit scene_peers row like every
	// other participant's (see PlanSceneStager in the backend), so it already
	// surfaces via myControlledPeers below without this clause.
	const isFocusPlayer = $derived(
		activeScene != null &&
			activeScene.kind === 'turn' &&
			currentPlayerID != null &&
			activeScene.focus_player_id === currentPlayerID,
	);

	const ownMainCharacter = $derived(
		currentPlayerID == null
			? null
			: (assets.find((a) => a.is_main_character && a.owner_id === currentPlayerID && !a.is_destroyed) ?? null),
	);

	const myControlledPeers = $derived(controlledPeers(activeScene, activeScenePeers, assets, currentPlayerID));

	// The peers this player may claim by speaking as them (CLAIM AND SPEAK AS in the list).
	const claimable = $derived(claimablePeers(activeScene, activeScenePeers, assets, currentPlayerID));

	// A claim this tab just won, kept until the scene's peer list catches up: the server's
	// answer arrives before the refetched list does, and without this the picker would see a
	// persona the list doesn't hold yet and show another until it did.
	let claimedHere = $state<{ sceneID: number; assetID: number }[]>([]);

	const personae = $derived.by<Persona[]>(() => {
		const list: Persona[] = [];
		// Character personae are available only while a scene is active.
		if (activeScene != null) {
			if (isFocusPlayer && ownMainCharacter) {
				list.push({
					kind: 'asset',
					assetID: ownMainCharacter.id,
					ownerID: ownMainCharacter.owner_id,
					label: ownMainCharacter.name,
				});
			}
			for (const peer of myControlledPeers) {
				// Don't list a character twice. Only the focus player's own MC is
				// pushed above, so a non-focus player whose MC the focus player
				// added to the scene reaches it here and must keep it.
				if (list.some((p) => p.kind === 'asset' && p.assetID === peer.id)) continue;
				list.push({ kind: 'asset', assetID: peer.id, ownerID: peer.owner_id, label: peer.name });
			}
			for (const c of claimedHere) {
				if (c.sceneID !== activeScene.id || list.some((p) => p.kind === 'asset' && p.assetID === c.assetID)) continue;
				const peer = assets.find((a) => a.id === c.assetID);
				if (peer && !peer.is_destroyed) {
					list.push({ kind: 'asset', assetID: peer.id, ownerID: peer.owner_id, label: peer.name });
				}
			}
		}
		list.push({ kind: 'self', label: selfName });
		return list;
	});

	// Both kept on this device (lib/savedText): the words in the box, and who speaks them.
	// lib/chatSpeaker says who that is, from the words, the player's pick and the list.
	const newBody = useSavedText(() => 'game:chat');
	const savedSpeaker = new SavedJson(
		useSavedText(() => 'game:chat:speaker'),
		speakerMemory,
		null,
	);
	const sceneID = $derived(activeScene?.id ?? null);
	const peerIDs = $derived(personae.flatMap((p) => (p.kind === 'asset' ? [p.assetID] : [])));
	const speaker = $derived(speakerFor(savedSpeaker.value, sceneID, newBody.value !== '', peerIDs));
	const selectedPersonaID = $derived(speaker.speaker);

	const selectedPersona = $derived(
		personae.find(
			(p) =>
				(p.kind === 'self' && selectedPersonaID === 'self') || (p.kind === 'asset' && p.assetID === selectedPersonaID),
		) ?? personae[personae.length - 1],
	);

	// Who the box speaks as, as an asset id: null as yourself. A peer's post says or
	// does (owner, 2026-12-05): the toggle shows only while you speak as a peer,
	// starts on Says, and stays as chosen for the rest of the scene.
	const speakingAsAssetID = $derived(
		selectedPersona && selectedPersona.kind === 'asset' ? selectedPersona.assetID : null,
	);
	const voice = $derived(speaker.voice);

	// Who speaks, or how, as the PLAYER changed it (the picker, claim and speak, Says / Does). A send's
	// key is for the message as it was sent, persona and voice included: a player who changes either
	// before sending again means a different message, which a repeated key would answer with the first
	// (the line staying under the wrong speaker). The app's own choice of speaker (a scene starting or
	// ending) is not a change of the player's and doesn't count.
	function playerChangedPersona() {
		newBody.forgetSendKey();
	}
	function setVoice(next: Voice) {
		if (next === voice) return;
		playerChangedPersona();
		savedSpeaker.value = pickedSpeaker(sceneID, { speaker: selectedPersonaID, voice: next });
	}

	/** Every way words get into the box by hand comes through here: as they start, they take the
	 *  speaker shown, and keep it until the box is empty. */
	function setWords(next: string) {
		if (newBody.value === '' && next !== '') {
			savedSpeaker.value = startedWords(savedSpeaker.value, sceneID, speaker);
		}
		newBody.value = next;
	}

	/** For an empty box taking a message's words back: it speaks as the message did. False, and
	 *  nothing changes, if that character can no longer speak. */
	function speakAsSent(message: { speakingAsAssetID: number | null; voice: Voice | null }): boolean {
		const was = message.speakingAsAssetID ?? 'self';
		if (was !== 'self' && !peerIDs.includes(was)) return false;
		savedSpeaker.value = startedWords(savedSpeaker.value, sceneID, { speaker: was, voice: message.voice ?? voice });
		return true;
	}

	let pickerOpen = $state(false);

	// Picking a peer from CLAIM AND SPEAK AS claims them at once, and the box then speaks as
	// them. Nothing about the box changes until the server says yes: if another player got
	// there first, the refusal shows as the chat's plain error line and the box stays as it
	// was. There is no unclaim; a mis-pick only changes who speaks for that peer in this scene.
	let claimingID = $state<number | null>(null);
	async function claimAndSpeak(peer: Asset) {
		if (claimingID != null || activeScene == null) return;
		const claimedIn = activeScene.id;
		claimingID = peer.id;
		error = '';
		try {
			await claimScenePeer(gameID, claimedIn, peer.id);
			claimedHere = [...claimedHere, { sceneID: claimedIn, assetID: peer.id }];
			savedSpeaker.value = pickedSpeaker(claimedIn, { speaker: peer.id, voice });
			playerChangedPersona();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not claim them.';
		} finally {
			claimingID = null;
			pickerOpen = false;
		}
	}
	let personaBtn = $state<HTMLButtonElement | null>(null);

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

	// The list closes the way any popup does: choosing an option (below), Escape,
	// or a tap anywhere outside the control and its list. Escape hands focus back
	// to the control so a keyboard user keeps their place; that button is not the
	// message box, so it never raises the soft keyboard.
	$effect(() => {
		if (!pickerOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			pickerOpen = false;
			personaBtn?.focus();
		};
		const onPointer = (e: PointerEvent) => {
			if (!(e.target as Element | null)?.closest('.persona-bar')) pickerOpen = false;
		};
		window.addEventListener('keydown', onKey);
		window.addEventListener('pointerdown', onPointer);
		return () => {
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('pointerdown', onPointer);
		};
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
	// Whose shape stands beside a message's byline: the speaker's, or, for a
	// character, its owning retinue's (a character always wears its owner's colour).
	const playerByID = (id: number | null) => (id == null ? null : (players.find((p) => p.id === id) ?? null));

	// ── Your unsent messages (DECISIONS "Your own chat message, from the tap") ──
	// The queue holds them (lib/chatOutbox); here they are drawn, at the foot of the feed, as
	// stand-ins that are never in the list (lib/chatUnsent). The server's copy takes over from the
	// answer or the live message, whichever comes first, and is held beside the list until the list
	// has it (`holdOwnPost`).
	const outbox = useChatOutbox(
		() => (currentPlayerID == null ? null : { gameID: Number(gameID), playerID: currentPlayerID }),
		(post, answered) => {
			holdOwnPost(feed, post);
			if (answered && post.deleted_at) wordsBack(answered);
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

	// ── Scene containers (Phase 4c) ────────────────────────────────────────────
	// Expansion is in-memory only (per session, per the plan) — a plain map of
	// explicit user overrides, keyed by scene id. Absent an override, a group
	// defaults to expanded while open (still active, or the window truncated
	// before its close) or while the unread divider falls inside it, and
	// collapsed once ended and fully read. The game's actual live scene (from
	// `activeScene`, not just "this group has no endPost yet") is always
	// expanded and cannot be collapsed — a truncated-but-really-already-ended
	// group the user hasn't loaded the close for is not locked, just defaulted.
	let sceneExpandOverrides = $state<Record<number, boolean>>({});

	function isSceneLive(group: SceneGroupItem): boolean {
		return activeScene != null && group.sceneID === activeScene.id;
	}

	// An unsent message is never folded away. None is ever in a Prologue claim, whose lines are all
	// the app's own, so a claim is never held open for one.
	function holdsUnsent(items: FeedItem[]): boolean {
		return items.some((i) =>
			i.kind === 'post' ? i.post.id < 0 : (i.kind === 'scene-group' || i.kind === 'plan-group') && holdsUnsent(i.items),
		);
	}

	function isSceneExpanded(group: SceneGroupItem): boolean {
		if (isSceneLive(group) || holdsUnsent(group.items)) return true;
		const override = sceneExpandOverrides[group.sceneID];
		if (override != null) return override;
		return group.open || group.unreadDividerInside;
	}

	function toggleSceneExpanded(group: SceneGroupItem) {
		// Held open: a tap would show nothing, and store a fold to snap shut later.
		if (isSceneLive(group) || holdsUnsent(group.items)) return;
		sceneExpandOverrides = { ...sceneExpandOverrides, [group.sceneID]: !isSceneExpanded(group) };
	}

	// ── Plan-resolution containers (hierarchy-plan S3) ────────────────────────
	// The plain (no-scene) rendering of a plan-resolution span collapses on
	// exactly the scene rule above, minus the isSceneLive lock: expanded while
	// the span is still open (no terminal post loaded — still resolving, or the
	// window truncated) or while the unread divider sits inside it, collapsed
	// once resolved and read, and an explicit tap always wins. The header and
	// the outcome footer stay visible either way, so a collapsed card still
	// says which plan resolved and how.
	let planExpandOverrides = $state<Record<number, boolean>>({});

	function isPlanExpanded(group: PlanGroupItem): boolean {
		if (holdsUnsent(group.items)) return true;
		const override = planExpandOverrides[group.planID];
		if (override != null) return override;
		return group.open || group.unreadDividerInside;
	}

	function togglePlanExpanded(group: PlanGroupItem) {
		if (holdsUnsent(group.items)) return;
		planExpandOverrides = { ...planExpandOverrides, [group.planID]: !isPlanExpanded(group) };
	}

	// ── Prologue claims ────────────────────────────────────────────────────────
	// A claim is one row, shut until it is tapped, even when it is new, and nothing but a tap opens
	// it (decisions/the-prologues-chat.md): not the unread divider, which goes above it, not a jump,
	// which lands on its row, and not your own send. By the claim's first post id.
	const openClaims = new SvelteSet<number>();

	function toggleClaim(postID: number) {
		if (!openClaims.delete(postID)) openClaims.add(postID);
	}

	// Recursively finds the containers whose *collapsed* contents would hide the
	// given post id — the whole outermost→innermost path, since expanding only
	// one of a nested pair still leaves the target hidden. A post that IS a
	// container's own header/footer (a scene's start post, a plan span's
	// resolving or outcome post) renders whatever the expansion state, so it
	// contributes no entry.
	type ContainerItem = SceneGroupItem | PlanGroupItem;
	function findCollapsingContainers(items: FeedItem[], postID: number): ContainerItem[] {
		for (const item of items) {
			if (item.kind !== 'scene-group' && item.kind !== 'plan-group') continue;
			if (item.kind === 'scene-group' && item.startPost?.id === postID) return [];
			if (item.resolvingPost?.id === postID || item.outcomePost?.id === postID) return [];
			if (containsPostID(item.items, postID)) {
				return [item, ...findCollapsingContainers(item.items, postID)];
			}
		}
		return [];
	}
	function containsPostID(items: FeedItem[], postID: number): boolean {
		return items.some((item) => {
			if (item.kind === 'post') return item.post.id === postID;
			if (item.kind === 'ranking-group' || item.kind === 'claim-group') {
				return item.posts.some((p) => p.id === postID);
			}
			if (item.kind === 'scene-group' || item.kind === 'plan-group') {
				return containsPostID(item.items, postID);
			}
			return false;
		});
	}
	function isContainerExpanded(item: ContainerItem): boolean {
		return item.kind === 'scene-group' ? isSceneExpanded(item) : isPlanExpanded(item);
	}
	function isFolded(item: ContainerItem): boolean {
		return (
			(item.kind === 'scene-group' ? sceneExpandOverrides[item.sceneID] : planExpandOverrides[item.planID]) === false
		);
	}
	function forceExpandContainer(item: ContainerItem) {
		if (item.kind === 'scene-group') {
			sceneExpandOverrides = { ...sceneExpandOverrides, [item.sceneID]: true };
		} else {
			planExpandOverrides = { ...planExpandOverrides, [item.planID]: true };
		}
	}

	// A span you folded opens for your own send, and stays open: folding again as the server takes
	// the message would move it out of sight. By request id, until the feed has drawn it (from a
	// history window it can't yet).
	const toShow = new SvelteSet<string>();
	$effect(() => {
		const items = feedItems;
		untrack(() => {
			for (const requestID of toShow) {
				const post = [...posts, ...feed.ownPosts].find((p) => p.request_id === requestID);
				const postID = post?.id ?? standInID(requestID);
				if (!containsPostID(items, postID)) continue;
				findCollapsingContainers(items, postID).filter(isFolded).forEach(forceExpandContainer);
				toShow.delete(requestID);
			}
		});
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
			for (const collapsing of findCollapsingContainers(feedItems, targetID)) {
				if (!isContainerExpanded(collapsing)) forceExpandContainer(collapsing);
			}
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
	// The field itself (the box that grows, the grey frame, the list) is
	// chat/ComposerField, shared with the edit field; this holds what is sent.
	let composer = $state<ReturnType<typeof ComposerField> | null>(null);
	// Saved on this device beside the words (`newBody`, above): the names picked in them, without
	// which a restored "@name" would ping nobody.
	const savedPicks = new SavedJson(
		useSavedText(() => 'game:chat:picks'),
		pickList,
		[],
	);
	// The names picked from the list that are still in the box.
	const picks = $derived(savedPicks.value);
	const setPicks = (next: PickedMention[]) => (savedPicks.value = next);
	// What the "#" list shows first under the scene: the assets named lately.
	const recentNamed = $derived(recentlyNamed([...posts, ...feed.ownPosts]));
	/** The box's words as they would be sent, each picked name as its token. */
	const wireWords = () => {
		const typed = trimmedWords(newBody.value, picks);
		return applyPickedMentions(typed.words, typed.picks);
	};
	// What the app adds around the words, in grey (null as yourself).
	const affix = $derived(
		composeAffix(
			speakingAsAssetID != null ? voice : null,
			selectedPersona?.kind === 'asset' ? selectedPersona.label : null,
			newBody.value,
		),
	);
	let error = $state('');
	let lastTypingSent = 0;
	let typingStopTimeout: ReturnType<typeof setTimeout> | null = null;

	function onInput() {
		const now = Date.now();
		if (now - lastTypingSent > 2500) {
			window.dispatchEvent(new CustomEvent('uneasy:typing', { detail: { typing: true, speakingAsAssetID } }));
			lastTypingSent = now;
		}
		if (typingStopTimeout) clearTimeout(typingStopTimeout);
		typingStopTimeout = setTimeout(stopTyping, 2000);
	}

	function stopTyping() {
		if (typingStopTimeout) clearTimeout(typingStopTimeout);
		typingStopTimeout = null;
		lastTypingSent = 0;
		window.dispatchEvent(new CustomEvent('uneasy:typing', { detail: { typing: false } }));
	}

	// The tap puts the message in the queue, which draws it, stores it and sends it (lib/chatOutbox);
	// then the box is empty and ready for the next. In that order: the queue has the words before the
	// box lets them go.
	function send() {
		const { words: body, picks: sentPicks } = trimmedWords(newBody.value, picks);
		if (!body) return;
		error = '';
		// What is sent is what is in the box, with each name picked from the list
		// that is still there, word for word, turned into its id token. A name the
		// player has edited since stays plain text and pings nobody.
		let wire: string;
		try {
			// An engine without regex lookbehind throws here: the text stays.
			wire = applyPickedMentions(body, sentPicks);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not send.';
			return;
		}
		// The box's own send key, so words that came back from an earlier try keep their id. Not that
		// of a message since deleted, which would answer with the empty line: these go as a new one.
		let id = newBody.sendKey();
		if ([...posts, ...feed.ownPosts].some((p) => p.request_id === id && p.deleted_at)) {
			newBody.forgetSendKey();
			id = newBody.sendKey();
		}
		const taken = outbox.send({
			id,
			maybeSaved: newBody.sendMaybeSaved,
			words: body,
			wire,
			picks: sentPicks,
			speakingAsAssetID,
			// The client always sends a voice with a peer post; the server accepts a
			// peer post without one only so the deploy can't break peer speech.
			voice: speakingAsAssetID != null ? voice : null,
		});
		if (!taken) return;
		// Words put back may have a post already: the queue is told now, not at the list's next change.
		outbox.seen([...posts, ...feed.ownPosts]);
		toShow.add(id);
		newBody.value = '';
		setPicks([]);
		newBody.forgetSendKey();
		// A send starts the next message over: an Escape on the last one's "@" must
		// not keep the list shut for this one's.
		composer?.resetMentions();
		stopTyping();
		goToSent();
	}

	// Sending your own message should always land you back at the tail, even if you'd scrolled up
	// to read history. From a history window that means "Return to now" too, not waited for.
	function goToSent() {
		if (feed.mode === 'history') void toNow.run();
		else scrollToBottomNow();
	}

	// A repeated try can be answered with a message since deleted (from another tab, say): nothing
	// was posted, so the words go back, to be sent as a new message.
	function wordsBack(sent: {
		words: string;
		picks: PickedMention[];
		speakingAsAssetID: number | null;
		voice: Voice | null;
	}) {
		error = 'That message was deleted.';
		if (newBody.value) {
			error += ` Unsent message: ${sent.words}`;
			return;
		}
		error += ' Send again to post these words.';
		if (speakAsSent(sent)) newBody.value = sent.words;
		else setWords(sent.words);
		setPicks(sent.picks);
	}

	// ── A message that did not get through ────────────────────────────────────
	function sendAgain(id: string) {
		closeUnsentSheet();
		outbox.sendAgain(id);
		for (const m of outbox.messages) if (m.state === 'waiting') toShow.add(m.id);
		goToSent();
	}

	/** Back into the box. With words already there, the two are one new message, the unsent first.
	 *  Into an empty box it is the same message again: its speaker, its voice and, if that speaker
	 *  can still speak, its id, so an unchanged resend can't post twice. */
	function putBack(id: string) {
		closeUnsentSheet();
		const message = outbox.take(id);
		if (!message) return;
		if (newBody.value.trim()) {
			newBody.value = `${message.words}\n${newBody.value}`;
			setPicks([...message.picks, ...shiftPicks(picks, message.words.length + 1)]);
		} else if (speakAsSent(message)) {
			newBody.restoreSent(message.words, message.id, message.maybeSaved);
			setPicks(message.picks);
		} else {
			setWords(message.words);
			setPicks(message.picks);
		}
		if (window.matchMedia('(pointer: fine)').matches) composer?.focus();
	}

	let unsentSheetID = $state<string | null>(null);
	let askPutBack = $state(false);
	const unsentSheetMessage = $derived(unsent.find((m) => m.id === unsentSheetID && m.state !== 'waiting') ?? null);
	// It went, or is on its way again, while the sheet was open.
	$effect(() => {
		if (unsentSheetID != null && unsentSheetMessage == null) closeUnsentSheet();
	});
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

	// Keys the list did not take. Enter sends; ↑ in an empty box starts an edit of
	// your latest message (owner, 2026-12-05: how a keyboard starts one), unless that
	// one is deleted.
	function onComposeKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void send();
			return;
		}
		if (
			e.key === 'ArrowUp' &&
			newBody.value === '' &&
			latestID != null &&
			// Your latest is then one the list does not have yet.
			!unsent.some((m) => m.state === 'waiting') &&
			!feed.ownPosts.some((p) => p.id > latestID) &&
			!posts.find((p) => p.id === latestID)?.deleted_at &&
			!e.shiftKey &&
			!e.altKey &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.isComposing
		) {
			e.preventDefault();
			startEdit(latestID);
		}
	}

	// ── Editing a message ─────────────────────────────────────────────────────
	// Ruled 2026-12-05 and 2026-12-23 ("Editing a chat message"): your own message
	// until the next row begins, and always your latest one; no persona change;
	// "(edited)" afterwards. It happens ON the message,
	// with Cancel and Save, not in the message box below (Discord's way was rejected).
	// The field is the message box's own (ComposerField), so the list and the grey
	// frame of a peer's Says / Does work in it the same way; a peer's voice may
	// change, who spoke may not, so no persona is shown as a choice.
	//
	// Only a LIVE window is sure to hold your newest message (a history slice can stop
	// short of it), so the latest-message rule is offered there only. The server
	// decides in the end: a 409 (the row has moved) comes back to the field as its
	// words, with what was typed still there.
	const latestID = $derived(feed.mode === 'live' ? latestOwnID(posts, currentPlayerID) : null);
	const rightsOf = (post: ChatPost) => messageRights(post, currentPlayerID, chatWindow, latestID);

	interface EditState {
		postID: number;
		/** The words as the field shows them: each token as its plain name. */
		body: string;
		picks: PickedMention[];
		/** A peer's post with a voice: the toggle and the grey frame. An old post
		 *  without one has neither, and an edit leaves its voice alone. */
		hasVoice: boolean;
		voice: Voice;
		/** As the edit began: a Save that changes neither the words nor what they
		 *  send is a Cancel (no "(edited)"). See `editChanged`. */
		base: EditBase;
		origVoice: Voice;
		saving: boolean;
		error: string;
	}
	let editing = $state<EditState | null>(null);
	let editField = $state<ReturnType<typeof ComposerField> | null>(null);

	const editPeerName = $derived.by(() => {
		if (!editing) return null;
		const post = posts.find((p) => p.id === editing!.postID);
		return post?.speaking_as_asset_id != null ? assetName(post.speaking_as_asset_id) : null;
	});
	const editAffix = $derived(
		editing && editing.hasVoice ? composeAffix(editing.voice, editPeerName, editing.body) : null,
	);

	function startEdit(postID: number) {
		const post = posts.find((p) => p.id === postID);
		if (!post || !rightsOf(post).canEdit) return;
		// ↑ again, or the sheet's Edit, while this post is already being edited: leave
		// the field as it is (reopening would drop what was typed).
		if (editing?.postID === postID) return;
		const { text, picks: names } = namesForEdit(post.body, players, assets);
		const v = post.speaking_as_asset_id != null ? asVoice(post.voice) : null;
		// What was typed the last time this message was being edited, if it was left unsaved.
		const saved = readJson(readSaved(editKey(postID), text.trim()), savedEdit);
		editing = {
			postID,
			body: saved?.body ?? text,
			picks: saved?.picks ?? names,
			hasVoice: v != null,
			voice: v ?? 'says',
			base: editBaseOf(post.body, text, names),
			origVoice: v ?? 'says',
			saving: false,
			error: '',
		};
		sheetPostID = null;
		// Focus the field, then bring the whole edit (field and its buttons) into view: a
		// latest message sits at the foot of the feed, and a phone's keyboard and message
		// box leave little room, so the focus alone can leave Save below the fold.
		void tick().then(() => {
			editField?.focus(true);
			const before = feedEl?.scrollTop ?? 0;
			feedEl?.querySelector('.message.editing')?.scrollIntoView({ block: 'nearest' });
			holdScrollTop += (feedEl?.scrollTop ?? 0) - before;
		});
	}

	const textOwner = useSavedTextOwner();
	const editKey = (postID: number) => savedKey(textOwner(), `game:chatedit:${postID}`);
	$effect(() => {
		if (!editing) return;
		const { postID, body, picks: names, base } = editing;
		// Kept when the edit would change what is sent, not only the words: a name
		// picked from the list is a change the words alone do not show.
		const unsaved = editChanged({ body, picks: names }, base) ? JSON.stringify({ body, picks: names }) : null;
		writeSaved(editKey(postID), unsaved, base.words);
	});

	function cancelEdit() {
		if (editing) writeSaved(editKey(editing.postID), null);
		editing = null;
	}

	async function saveEdit() {
		const ed = editing;
		if (!ed || ed.saving) return;
		const { words: body } = editPicks({ body: ed.body, picks: ed.picks }, ed.base);
		if (!body) return;
		// Nothing changed: leave as a Cancel would. Saving it would stamp "(edited)" on
		// words, or names, that are the same.
		const changed = editChanged({ body: ed.body, picks: ed.picks }, ed.base);
		if (!changed && (!ed.hasVoice || ed.voice === ed.origVoice)) {
			if (editing?.postID === ed.postID) editing = null;
			return;
		}
		// Guarded: a second tap or Enter while the request is out does nothing.
		ed.saving = true;
		ed.error = '';
		const key = editKey(ed.postID);
		try {
			// The names go back to tokens exactly as a send does it.
			// Only the voice changed: the stored body goes back as it is, so no name is rebuilt.
			const wire = changed ? editWire({ body: ed.body, picks: ed.picks }, ed.base) : ed.base.stored;
			const { post } = await editPlayerPost(gameID, ed.postID, wire, {
				voice: ed.hasVoice ? ed.voice : null,
			});
			// The socket carries it to everyone, this tab included; replacing here too
			// shows it without waiting for it, and is the same post twice.
			replacePost(feed, post);
			writeSaved(key, null);
			if (editing?.postID === ed.postID) editing = null;
		} catch (e) {
			// A 409 here means the message was deleted, or its row has passed and it is
			// no longer your latest: the server's words, the field kept with what was
			// typed, and Cancel to leave.
			ed.error = e instanceof Error ? e.message : 'Could not save.';
		} finally {
			ed.saving = false;
		}
	}

	function onEditKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			void saveEdit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelEdit();
		}
	}

	// The post being edited leaving the window (a "Return to now" swap) ends the edit,
	// and so does its deletion (from another tab), which also drops the saved words.
	$effect(() => {
		if (!editing) return;
		const post = posts.find((p) => p.id === editing!.postID);
		if (post?.deleted_at) writeSaved(editKey(post.id), null);
		if (!post || post.deleted_at) editing = null;
	});

	// ── A message's sheet ─────────────────────────────────────────────────────
	// A long-press on a phone, the "⋯" for a mouse and a keyboard: the same sheet.
	// It holds the post's ID, not a copy, so a message edited while it is open (by
	// its author, in another tab) shows its new words here at once, and the row
	// moving on takes Delete away; it closes if the post leaves the window or is
	// deleted.
	let sheetPostID = $state<number | null>(null);
	const sheetPost = $derived(sheetPostID == null ? null : (posts.find((p) => p.id === sheetPostID) ?? null));
	const sheetRights = $derived(sheetPost ? rightsOf(sheetPost) : null);
	$effect(() => {
		if (sheetPostID != null && (sheetPost == null || sheetPost.deleted_at)) sheetPostID = null;
	});
	let deletingID = $state<number | null>(null);
	let deleteError = $state('');

	function openSheet(postID: number) {
		if (editing?.postID === postID) return;
		deleteError = '';
		sheetPostID = postID;
	}
	function closeSheet() {
		sheetPostID = null;
	}

	async function deleteMessage() {
		const post = sheetPost;
		if (!post) return;
		deleteError = '';
		deletingID = post.id;
		try {
			// A second tap while the request is out sends nothing (lib/chatFeed).
			if (!(await deleteOwnPost(feed, post.id))) return;
			writeSaved(editKey(post.id), null);
			// A Send whose answer was lost left its key on the words in the box. If it
			// made this message, that key would now answer with the empty line. Any
			// other words keep theirs: without it, a send that landed would post twice.
			if (wireWords() === post.body) newBody.forgetSendKey();
			if (sheetPostID === post.id) closeSheet();
		} catch (e) {
			if (sheetPostID === post.id) deleteError = e instanceof Error ? e.message : 'Could not delete.';
		}
		deletingID = null;
	}

	// Who a message is "from": a peer's name when it speaks as a peer.
	function speakerName(post: ChatPost): string {
		return post.speaking_as_asset_id != null
			? assetName(post.speaking_as_asset_id) || playerName(post.author_id)
			: playerName(post.author_id);
	}
	const sheetHeading = $derived(
		sheetPost
			? `${sheetPost.author_id === currentPlayerID ? 'Your message' : speakerName(sheetPost)} · ${fmtTime(sheetPost.created_at)}`
			: '',
	);
	// The message as it is drawn: what the sheet shows and Copy text copies.
	function shownText(post: ChatPost): string {
		return copyTextOf(post, post.speaking_as_asset_id != null, speakerName(post), players, assets);
	}

	async function copyText() {
		const post = sheetPost;
		closeSheet();
		if (!post) return;
		try {
			await navigator.clipboard.writeText(shownText(post));
		} catch {
			error = 'Could not copy the text.';
		}
	}

	// "Unread from here" moves the marker back to just before the message. The
	// feed's own reading must not push it straight forward again while that message
	// is on screen, so a rewind HOLDS reports (see scheduleReadReport) until new
	// reading happens: the reader scrolls well away from where they were, or leaves
	// the pane. It is a rule about the reader, not a timer.
	async function unreadFromHere() {
		const post = sheetPost;
		closeSheet();
		if (!post) return;
		holdReadReports();
		try {
			await rewindMarkerTo(feed, post.id);
		} catch (e) {
			readHold = false;
			error = e instanceof Error ? e.message : 'Could not mark it unread.';
		}
	}

	function fmtTime(iso: string) {
		return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function fmtFullTime(iso: string) {
		return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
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
	<header class="panel-header">
		{#if showName}
			<PaneName
				pane="chat"
				marked={unsent.some((m) => m.state !== 'waiting') ? 'unsent' : unreadMention ? 'mention' : unreadCount > 0}
			/>
		{/if}
		<!-- Two halves and, from three columns up, the column's name before them.
		     On a phone there is no heading: the tab already says "Chat". The switch
		     is on the left, where a thumb rests; Tones are reference for what is
		     said, so they sit where it is said, as the same half-width › row that
		     Laws and Rumors are in the closing recap. The count is bare ("Tones 0"
		     when none are set): the row said "Tones · 0 set" until the owner
		     ruled the word out (2026-12-04, after 2026-11-26's wording). -->
		<label class="hide-edits-toggle" title="Hide edits and no-op notices">
			<input type="checkbox" role="switch" checked={hideEdits} onchange={toggleHideEdits} />
			<span>Hide edits</span>
		</label>
		<button type="button" class="tap-row tones-row" aria-haspopup="dialog" onclick={onOpenTones}>
			<span class="tones-mark" aria-hidden="true"><FlagGlyph size={18} /></span>
			<span class="tones-word">
				<span class="tones-label">
					Tones{#if tonesNew}<NewDot corner label="Tones changed" />{/if}
				</span>
			</span>
			<span class="tones-count">{tonesSetCount}</span>
			<RowMark kind="arrow" />
		</button>
	</header>

	<!--
		A plan resolution's terminal post, shared by both renderings of the span (the
		plain one and the plan-scene it folds into). It is an ordinary line under the
		span's rule, and it stays visible when the span is folded, so a shut span
		still says how the plan landed and what comes next. How it landed is the
		header's status word (Make, Mar, Fell through); this line is the sentence
		behind it, so it does not say the word a second time.
	-->
	{#snippet planOutcome(post: ChatPost)}
		<div class="plan-outcome" data-post-id={post.id} data-code={post.system_code} title={fmtFullTime(post.created_at)}>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html renderBody(post)}
		</div>
	{/snippet}

	<!--
		One log line: a family mark, then the words. War's lines wear the barbute in
		war red in the mark's place (a war posts a line for every player on every row,
		so they are worth picking out). An asset line wears its asset's type icon, the
		mark the app shows for that asset everywhere (assetTypeForLogPost says which
		type; a line whose asset is not in the list gets an empty slot, never a crest).
		A join line wears the joiner's shape in their colour, empty if the roster
		lacks them. Every other family is one of LogMark's.
	-->
	{#snippet logMark(family: string | null, assetType: Asset['asset_type'] | null = null, joiner: Player | null = null)}
		<span class="log-mark" aria-hidden="true">
			{#if family === 'war'}
				<BarbuteMark />
			{:else if family === 'demand'}
				<!-- The hand stays red on an important line too, where the other marks turn gold. -->
				<DemandHandMark />
			{:else if family === 'no_asset'}
				<NoAssetGlyph size={16} />
			{:else if family === 'asset'}
				{#if assetType}<AssetTypeIcon type={assetType} size={16} />{/if}
			{:else if family === 'player'}
				{#if joiner}<PlayerShape player={joiner} />{/if}
			{:else}
				<LogMark {family} />
			{/if}
		</span>
	{/snippet}

	<!--
		One entry inside an opened Prologue claim: a law or rumor, an asset with the notes the claim
		wrote on it, or "no other asset". A log line, so a tap shows its time, but with no sentence
		around it: colour says how an asset came (gold from the tile, the text's colour for one made
		from a card, blue for a take, which also says "Took"). Each post it draws is marked with its
		id, so what has been on screen is counted as for any line.
	-->
	{#snippet claimLine(line: Exclude<ClaimLine, { kind: 'other' }>)}
		<!-- A title's note goes on the main character, who is always a peer. -->
		{@const assetType =
			line.kind === 'asset' ? (line.from === 'title' ? 'peer' : assetTypeForLogPost(line.post, assets)) : null}
		{@const words = claimLineWords(line, assetType)}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			class={['log', 'claim-line', line.kind, line.kind === 'asset' && `from-${line.from}`]}
			class:show-time={revealedTimeID === line.post.id}
			data-post-id={line.post.id}
			data-code={line.post.system_code}
			title={fmtFullTime(line.post.created_at)}
			onclick={(e) => toggleTimeReveal(line.post.id, e.currentTarget)}
		>
			{#if line.kind === 'words'}
				{@render logMark(line.family)}
			{:else if line.kind === 'asset'}
				{@render logMark('asset', assetType)}
			{:else}
				{@render logMark('no_asset')}
			{/if}
			<span class="log-body">
				{#if words}<span class="sr-only">{words} </span>{/if}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html renderBody({ ...line.post, body: line.body })}
			</span>
			<span class="time-chip log-time">{fmtTime(line.post.created_at)}</span>
			{#if line.kind === 'asset'}
				{#each line.notes as note (note.post.id)}
					<span class="claim-note" data-post-id={note.post.id === line.post.id ? undefined : note.post.id}>
						<span class="note-mark" aria-hidden="true"><LogMark family="marginalia" /></span>
						<span class="note-words">
							<span class="sr-only">{claimNoteWords(line)} </span>
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							{@html renderBody({ ...note.post, body: note.body })}
						</span>
					</span>
				{/each}
			{/if}
		</div>
	{/snippet}

	<!--
		One log line, the whole of an ordinary post by the app.

		A roll's line (lib/rollLine) is the exception in two ways (DECISIONS "The roll's sheet"). Until
		this player has seen the dice it keeps the result back. And it has "See the dice" under it, seen or
		not, which opens the roll's sheet; it is there before the list of seen rolls has answered, so the
		line's height doesn't change when it does.
	-->
	{#snippet logLine(post: ChatPost, continuesRun: boolean)}
		{@const roll = rollsSeen ? rollLine(post, plans, currentPlayerID) : null}
		{@const rollState = roll ? rollsSeen?.state(roll.rollID) : undefined}
		{@const keptBack = rollState === 'unseen' || rollState === 'asking' ? (roll?.keptBack ?? null) : null}
		<!-- Tap-to-reveal the timestamp; supplementary metadata only (the
		     full date also lives in `title`), so the row stays a plain div. -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			class="log"
			class:important={post.severity >= SEVERITY.IMPORTANT}
			class:trace={post.severity < SEVERITY.DEFAULT}
			class:continues-run={continuesRun}
			class:show-time={revealedTimeID === post.id}
			data-post-id={post.id}
			data-code={post.system_code}
			title={fmtFullTime(post.created_at)}
			onclick={(e) => toggleTimeReveal(post.id, e.currentTarget)}
		>
			{@render logMark(
				markForCode(post.system_code),
				assetTypeForLogPost(post, assets),
				playerByID(joinedPlayerID(post)),
			)}
			<span class="log-body" id={roll ? `roll-words-${post.id}` : undefined}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html renderBody(keptBack == null ? post : { ...post, body: keptBack })}
			</span>
			<span class="time-chip log-time">{fmtTime(post.created_at)}</span>
			{#if roll}
				<button
					type="button"
					class="action-btn secondary roll-see"
					aria-haspopup="dialog"
					aria-describedby="roll-words-{post.id}"
					onclick={(e) => pressSeeTheDice(e, roll.rollID, openRoll)}
				>
					See the dice
				</button>
			{/if}
		</div>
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
		{:else if item.kind === 'ranking-group'}
			<div
				class="ranking-group"
				class:continues-run={item.continuesRun}
				data-post-id={item.posts[0].id}
				data-code={item.posts[0].system_code}
			>
				{#each item.posts as post (post.id)}
					{#if post.system_code === 'ranking.category'}
						<h4 class="ranking-category" data-post-id={post.id}>
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							{@html renderBody(post)}
						</h4>
					{:else if post.system_code === 'ranking.standing'}
						<div class="ranking-standing" data-post-id={post.id}>
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							{@html renderBody(post)}
						</div>
					{:else if post.system_code === 'ranking.updated'}
						<!-- The group's own mark slot (log-marks S2). This post is
						     SeverityBoundary but never reaches the boundary branch below
						     — every ranking.* post collapses in here — so the headline is
						     where the podium goes. -->
						<div class="ranking-headline" data-post-id={post.id}>
							{@render logMark('ranking')}
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							<span>{@html renderBody(post)}</span>
							<span class="time-chip log-time">{fmtTime(post.created_at)}</span>
						</div>
					{:else}
						<div class="ranking-line" data-post-id={post.id}>
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							{@html renderBody(post)}
						</div>
					{/if}
				{/each}
			</div>
		{:else if item.kind === 'claim-group'}
			{@const claim = readClaim(item.posts)}
			{@const isOpen = openClaims.has(claim.postID)}
			<!-- The row carries the first post's id, so a claim is seen, jumped to and held in place as
			     one; its lines, drawn only when it is open, carry their own. -->
			<div class="claim disclosure" class:has-body={isOpen} class:after-claim={item.afterClaim}>
				<ClaimRow
					{claim}
					{players}
					expanded={isOpen}
					data-post-id={claim.postID}
					data-code={item.posts[0].system_code}
					aria-controls={isOpen ? `claim-body-${claim.postID}` : undefined}
					onclick={() => toggleClaim(claim.postID)}
				/>
				{#if isOpen}
					<div class="claim-body" id={`claim-body-${claim.postID}`}>
						{#each claim.lines as line (line.post.id)}
							{#if line.kind === 'other'}
								{@render logLine(line.post, false)}
							{:else}
								{@render claimLine(line)}
							{/if}
						{/each}
					</div>
				{/if}
			</div>
		{:else if item.kind === 'scene-group'}
			{@const data = item.startPost ? parseSceneStartedData(item.startPost.system_data) : null}
			{@const focusColor = data ? playerColorByID(data.focus_player_id, players) : undefined}
			{@const live = isSceneLive(item)}
			{@const isExpanded = isSceneExpanded(item)}
			{@const plan = item.resolvingPost ? planInfoFor(item.planID) : null}
			{@const banner = item.startPost ? item.startPost.body : 'Scene in progress (earlier posts not loaded)'}
			<!-- A finished scene folds to the line it was ended with (the Public Record's), under its
			     title card; one with no line (ended before the line existed) folds as it always has. -->
			{@const recordLine = plan ? '' : sceneRecordLine(item.endPost)}
			{@const foldedToLine = !live && !isExpanded && recordLine !== ''}
			<div
				class="scene-group span"
				class:plan-scene={item.resolvingPost != null}
				class:disclosure={!live}
				class:has-body={(isExpanded && !live) || foldedToLine}
			>
				<!-- A plan-scene folds its resolution span in rather than nesting two
				     containers (hierarchy-plan S3): the header is the plan's (its mark,
				     name, preparer, status) and the scene's own banner becomes the first
				     line under the rule. The four plan types that stage a scene arrive
				     here; every other plan's resolution is the plain span below. -->
				<SpanHeader
					class="scene-header"
					data-post-id={item.startPost?.id}
					data-scene-id={item.sceneID}
					family={plan ? planMarkFamily(plan.planType) : 'scene'}
					markColor={plan ? undefined : focusColor}
					title={plan && item.resolvingPost
						? planHeaderName(plan.planType, item.resolvingPost.body)
						: data?.location
							? data.location
							: banner}
					eyebrow={!plan && data?.location ? data.time_label : ''}
					placeIsAsset={data?.location_is_asset ?? false}
					preparer={plan?.preparer}
					status={plan
						? resolutionStatus(item.outcome, plan.planType)
						: live
							? { word: 'Live', tone: 'neutral' }
							: null}
					expanded={isExpanded}
					locked={live}
					unread={item.unreadCount > 0}
					aria-controls={isExpanded && !live ? `span-body-scene-${item.sceneID}` : undefined}
					onclick={() => toggleSceneExpanded(item)}
				/>
				{#if foldedToLine}
					<p class="scene-summary">
						{recordLine}{#if item.messageCount > 0}{' '}<span class="scene-count">
								{`· ${item.messageCount} ${item.messageCount === 1 ? 'message' : 'messages'}`}
							</span>{/if}
					</p>
				{/if}
				{#if !foldedToLine && (plan || data?.situation || data?.prompt || (data && data.participants.length > 0) || isExpanded || item.outcomePost)}
					<div class="span-body" id={`span-body-scene-${item.sceneID}`}>
						{#if plan && item.resolvingPost}
							<div class="scene-banner" data-post-id={item.resolvingPost.id} data-code={item.resolvingPost.system_code}>
								<span class="scene-banner-mark" style:color={focusColor} aria-hidden="true">
									<LogMark family="scene" />
								</span>
								<span>{banner}</span>
							</div>
						{/if}
						<!-- The situation is the scene's first words: no speaker, no mark. It is drawn
						     here and nowhere else, from the one scene.started post. A scene from before
						     it was asked for has none, and keeps the prompt it was stored with, which is
						     where it was always drawn. -->
						{#if data?.situation}
							<p class="scene-opening">{data.situation}</p>
						{:else if data?.prompt}
							<p class="scene-prompt">{data.prompt}</p>
						{/if}
						{#if data && data.participants.length > 0}
							<p class="scene-participants">
								With {#each data.participants as name, i (i)}{#if i > 0}{i === data.participants.length - 1
											? ' and '
											: ', '}{/if}<AssetName {name} id={data.participantIDs[i]} />{/each}
							</p>
						{/if}
						{#if isExpanded}
							{#each item.items as inner (inner.key)}
								{@render feedEntry(inner, true)}
							{/each}
						{/if}
						{#if item.outcomePost}
							<!-- Always shown, folded or not: chronologically it precedes the
							     "the scene ends" line (EmitPlanResolved writes it before
							     closePlanSceneIfAny), but it reads as the span's result. -->
							{@render planOutcome(item.outcomePost)}
						{/if}
					</div>
				{/if}
			</div>
		{:else if item.kind === 'plan-group'}
			{@const isExpanded = isPlanExpanded(item)}
			{@const plan = planInfoFor(item.planID)}
			<div class="plan-group span disclosure" class:has-body={isExpanded && item.items.length > 0}>
				<!-- Unlike a live scene (which the server confirms is still running, and
				     so locks open), an open span may equally mean the window was truncated
				     before the terminal post — so it stays foldable. It carries a caret
				     only when there is something inside to fold; the outcome line sits
				     outside the fold. -->
				<SpanHeader
					class="scene-header plan-header"
					data-post-id={item.resolvingPost.id}
					data-code={item.resolvingPost.system_code}
					data-plan-id={item.planID}
					family={planMarkFamily(plan.planType)}
					title={planHeaderName(plan.planType, item.resolvingPost.body)}
					preparer={plan.preparer}
					status={resolutionStatus(item.outcome, plan.planType)}
					expanded={isExpanded}
					caret={item.items.length > 0}
					unread={item.unreadCount > 0}
					aria-controls={isExpanded && item.items.length > 0 ? `span-body-plan-${item.planID}` : undefined}
					onclick={() => togglePlanExpanded(item)}
				/>
				{#if (isExpanded && item.items.length > 0) || item.outcomePost}
					<div class="span-body" id={`span-body-plan-${item.planID}`}>
						{#if isExpanded}
							{#each item.items as inner (inner.key)}
								{@render feedEntry(inner, inScene)}
							{/each}
						{/if}
						{#if item.outcomePost}
							{@render planOutcome(item.outcomePost)}
						{/if}
					</div>
				{/if}
			</div>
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
				{@render logLine(post, item.continuesRun)}
			{:else if post.deleted_at}
				<!-- A deleted message (owner, 2026-12-23) leaves this line, the same for
				     everyone: no persona, no actions of its own, and "Hide edits" never
				     hides it. -->
				<div class="message msg-deleted" data-post-id={post.id} title={fmtFullTime(post.created_at)}>
					<!-- One span: .message stacks its children. -->
					<span><PlayerName {players} id={post.author_id} /> deleted a message</span>
				</div>
			{:else}
				{@const inCharacter = post.speaking_as_asset_id != null}
				{@const speakingAsset = inCharacter ? assets.find((a) => a.id === post.speaking_as_asset_id) : undefined}
				{@const color = speakingAsset
					? playerColorByID(speakingAsset.owner_id, players)
					: playerColorByID(post.author_id, players)}
				{@const personaName = inCharacter
					? speakingAsset?.name || playerName(post.author_id)
					: playerName(post.author_id)}
				{@const borrowed = speakingAsset != null && speakingAsset.owner_id !== post.author_id}
				{@const shapeOf = playerByID(speakingAsset ? speakingAsset.owner_id : post.author_id)}
				<!-- A peer's post either Says (its words quoted, the name above) or Does
				     (one paragraph that begins with its name). A post with no voice, old
				     or sent without one, reads as it always did (owner, 2026-12-05). -->
				{@const voice = inCharacter ? asVoice(post.voice) : null}
				{@const frame = saysFrame(post.body)}
				{@const mentionsMe = mentionsPlayer(post, currentPlayerID)}
				{@const editingThis = editing != null && editing.postID === post.id}
				{@const mine = unsentByStandIn.get(post.id)}
				{@const failed = mine != null && mine.state !== 'waiting' ? mine : null}
				{@const row = mine ? rows.get(mine.id) : undefined}
				{@const continues = item.continuesSpeaker && !editingThis && !(mine && afterRow.has(mine.id))}
				{@const grouped = continues && voice !== 'does'}
				<!-- The edit field's list is the scene the post was written in, if that
				     scene is the one running; the live scene's peers are not its candidates. -->
				{@const sceneOfPost = activeScene != null && activeScene.id === post.scene_id ? activeScene : null}
				<!-- A character always wears its OWNING retinue's colour, no
				     matter who is roleplaying it right now (owner ruling,
				     2026-07-19); only the byline tag names the puppeteer, and
				     only when they're borrowing a peer they don't own. Posts as
				     oneself keep the author's own colour. The shape beside the
				     name is that same player's, so the byline reads without
				     colour. -->
				<!-- A tap shows the time; a long-press (touch) opens the message's sheet,
				     and the "⋯" (hover or focus) does the same for a mouse and a keyboard.
				     While the message is being edited neither applies: the press is the
				     field's. An unsent message has no time: once it has failed, a tap opens
				     its sheet, and while it is on its way a tap does nothing. -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div
					class="message"
					data-post-id={mine ? undefined : post.id}
					data-unsent={mine?.id}
					class:unsent={mine != null}
					class:own={post.author_id === currentPlayerID}
					class:in-character={inScene && inCharacter}
					class:table-talk={inScene && !inCharacter}
					class:mentions-me={mentionsMe}
					class:continues-speaker={continues}
					class:show-time={revealedTimeID === post.id}
					class:editing={editingThis}
					style:--player-color={color}
					title={editingThis || mine ? undefined : fmtFullTime(post.created_at)}
					onclick={editingThis || (mine && !failed)
						? undefined
						: (e) => {
								if (!failed) toggleTimeReveal(post.id, e.currentTarget);
								// A name in the words opens its own card.
								else if (!(e.target as Element).closest('button, a')) openUnsentSheet(failed.id);
							}}
					use:longPress={{
						onLongPress: () => (failed ? openUnsentSheet(failed.id) : openSheet(post.id)),
						enabled: failed != null || (!editingThis && listIDs.has(post.id)),
					}}
				>
					{#if editingThis && editing}
						{@const ed = editing}
						<!-- Editing in place (ruled 2026-12-05): the words become a field on the
						     message itself. The persona is not a choice: who spoke is part of
						     what happened. A Does has no byline in the feed, and its grey frame
						     already begins with the peer's name. The name takes no id here: a
						     name in a message being edited doesn't press. -->
						{@const shownVoice = ed.hasVoice ? ed.voice : voice}
						{#if shownVoice !== 'does'}
							<span class="msg-byline">
								<span class="msg-who">
									{#if shapeOf}<PlayerShape player={shapeOf} />{/if}
									<span class="msg-author">
										{#if shownVoice === 'says' || (inScene && inCharacter)}<AssetName
												name={personaName}
											/>{:else}{personaName}{/if}
									</span>
								</span>
								{#if borrowed}
									<span class="msg-player-tag">({playerName(post.author_id)})</span>
								{/if}
							</span>
						{/if}
						<div class="msg-edit" role="group" aria-label="Editing your message">
							<div class="edit-head">
								<span class="edit-label">Editing</span>
								{#if ed.hasVoice}
									<VoiceToggle bind:voice={ed.voice} />
								{/if}
							</div>
							<div class="edit-field">
								<ComposerField
									bind:this={editField}
									recentIDs={recentNamed}
									bind:value={ed.body}
									bind:picks={ed.picks}
									affix={editAffix}
									speakingAsAssetID={post.speaking_as_asset_id}
									{currentPlayerID}
									{players}
									{assets}
									scene={sceneOfPost}
									scenePeers={sceneOfPost ? activeScenePeers : []}
									menuID="mention-menu-edit"
									label="Edit your message"
									onkey={onEditKey}
								/>
							</div>
							{#if ed.error}<ErrorText message={ed.error} extra="error" />{/if}
							<div class="edit-actions">
								<button type="button" class="action-btn secondary" onclick={cancelEdit}>Cancel</button>
								<button
									type="button"
									class="action-btn primary"
									aria-busy={ed.saving ? 'true' : 'false'}
									disabled={ed.saving || !ed.body.trim()}
									onclick={saveEdit}
								>
									Save
								</button>
							</div>
						</div>
					{:else if voice === 'does'}
						<!-- Does: the shape and the peer's name in italics run into the words as
						     one paragraph. The "mentions you" mark has no byline to sit in, so it
						     takes its own line above. -->
						{#if mentionsMe}
							<span class="msg-byline mention-line">
								<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
							</span>
						{/if}
						<span class="msg-body msg-does">
							{#if shapeOf}<PlayerShape player={shapeOf} />{' '}{/if}<span class="msg-author">
								<AssetName name={personaName} id={post.speaking_as_asset_id} />
							</span>{#if borrowed}{' '}<span class="msg-player-tag">
									({playerName(post.author_id)})
								</span>{/if}{' '}<MentionedText body={post.body} {players} {assets} />{#if post.edited_at}{' '}<span
									class="msg-edited"
								>
									(edited)
								</span>{/if}
						</span>
					{:else if grouped}
						<!-- A later message in a run (DECISIONS, 2026-12-07): no byline. What the byline
						     carried moves onto the message: the time (tap, or hover), "mentions you" on its
						     own line above, and the speaker's name, hidden, for a screen reader. -->
						{#if mentionsMe}
							<span class="msg-byline mention-line">
								<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
							</span>
						{/if}
						<span class="msg-body">
							<span class="sr-only">
								{personaName}{#if borrowed}{' '}({playerName(post.author_id)}){/if}:
							</span>{#if voice === 'says'}{frame.open}{/if}<MentionedText
								body={post.body}
								{players}
								{assets}
							/>{#if voice === 'says'}{frame.close}{/if}{#if post.edited_at}{' '}<span class="msg-edited">
									(edited)
								</span>{/if}
						</span>
					{:else}
						<span class="msg-byline">
							<span class="msg-who">
								{#if shapeOf}<PlayerShape player={shapeOf} />{/if}
								<span class="msg-author">
									{#if voice === 'says' || (inScene && inCharacter)}<AssetName
											name={personaName}
											id={post.speaking_as_asset_id}
										/>{:else}{personaName}{/if}
								</span>
							</span>
							{#if borrowed}
								<span class="msg-player-tag">({playerName(post.author_id)})</span>
							{/if}
							{#if mentionsMe}
								<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
							{/if}
						</span>
						<span class="msg-body">
							{#if voice === 'says'}{frame.open}{/if}<MentionedText
								body={post.body}
								{players}
								{assets}
							/>{#if voice === 'says'}{frame.close}{/if}{#if post.edited_at}{' '}<span class="msg-edited">
									(edited)
								</span>{/if}
						</span>
					{/if}
					{#if !editingThis && (!mine || failed)}
						<div class="time-chip msg-chip" class:only-more={failed != null}>
							{#if !failed}<span class="msg-time">{fmtTime(post.created_at)}</span>{/if}
							<!-- The way in for a mouse and a keyboard, where there is no long-press: shown
							     on hover or focus (never on a touch screen), a 44px tap area. Three
							     dots drawn, not typed. -->
							{#if failed || listIDs.has(post.id)}
								<button
									type="button"
									class="msg-more"
									aria-label="Message actions"
									aria-haspopup="dialog"
									onclick={(e) => {
										e.stopPropagation();
										if (failed) openUnsentSheet(failed.id);
										else openSheet(post.id);
									}}
								>
									<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
										<circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
									</svg>
								</button>
							{/if}
						</div>
					{/if}
				</div>
				{#if row}<UnsentRow {row} onSendAgain={sendAgain} onEdit={editUnsent} />{/if}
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
		{#if currentPlayerID != null && (personae.length > 1 || claimable.length > 0)}
			{@const selfPlayer = playerByID(currentPlayerID)}
			{@const selfColor = playerColorByID(currentPlayerID, players)}
			<!-- Shown only when there is a choice to make: outside a scene you simply
			     speak as yourself. The name wears the speaker's full colour (the
			     owner's, for a peer), with no muting: a peer's name is in italics,
			     the way it reads everywhere else; yourself is upright. The visible
			     label is gone, so the button names itself "Speaking as …". -->
			{@const personaOwner = selectedPersona?.kind === 'asset' ? playerByID(selectedPersona.ownerID) : selfPlayer}
			{@const personaColor =
				selectedPersona?.kind === 'asset' ? playerColorByID(selectedPersona.ownerID, players) : selfColor}
			<div class="persona-row">
				<div class="persona-bar">
					<button
						type="button"
						class="persona-btn"
						bind:this={personaBtn}
						style:--player-color={personaColor}
						onclick={() => {
							pickerOpen = !pickerOpen;
						}}
						aria-haspopup="listbox"
						aria-expanded={pickerOpen}
						aria-label={`Speaking as ${selectedPersona?.label ?? selfName}`}
					>
						<span class="persona-who">
							{#if personaOwner}<PlayerShape player={personaOwner} />{/if}
							<span class="persona-value">
								{#if selectedPersona?.kind === 'asset'}<AssetName
										name={selectedPersona.label}
									/>{:else}{selectedPersona?.label ?? selfName}{/if}
							</span>
						</span>
						<RowMark kind="caret" open={pickerOpen} />
					</button>
					{#if pickerOpen}
						<ul class="persona-menu" role="listbox">
							{#each personae as p (p.kind === 'self' ? 'self' : p.assetID)}
								{@const isSelected =
									(p.kind === 'self' && selectedPersonaID === 'self') ||
									(p.kind === 'asset' && selectedPersonaID === p.assetID)}
								{@const optionOwner = p.kind === 'asset' ? playerByID(p.ownerID) : selfPlayer}
								<li>
									<button
										type="button"
										class="persona-option"
										class:selected={isSelected}
										style:--player-color={p.kind === 'asset' ? playerColorByID(p.ownerID, players) : selfColor}
										onclick={() => {
											const picked = p.kind === 'self' ? 'self' : p.assetID;
											if (selectedPersonaID !== picked) playerChangedPersona();
											savedSpeaker.value = pickedSpeaker(sceneID, { speaker: picked, voice });
											pickerOpen = false;
										}}
										role="option"
										aria-selected={isSelected}
									>
										<span class="persona-who">
											{#if optionOwner}<PlayerShape player={optionOwner} />{/if}
											<span class="persona-option-name">
												{#if p.kind === 'asset'}<AssetName name={p.label} />{:else}{p.label}{/if}
											</span>
										</span>
										{#if isSelected}<span class="persona-tick"><ToneMark tone="success" /></span>{/if}
									</button>
								</li>
							{/each}
							{#if claimable.length > 0}
								<!-- Peers nobody plays: picking one claims them (above). -->
								<li role="presentation" class="persona-part">Claim and speak as</li>
								{#each claimable as peer (peer.id)}
									{@const owner = playerByID(peer.owner_id)}
									<li>
										<button
											type="button"
											class="persona-option"
											style:--player-color={playerColorByID(peer.owner_id, players)}
											onclick={() => claimAndSpeak(peer)}
											disabled={claimingID != null}
											role="option"
											aria-selected="false"
										>
											<span class="persona-who">
												{#if owner}<PlayerShape player={owner} />{/if}
												<span class="persona-option-name"><AssetName name={peer.name} /></span>
											</span>
											<span class="persona-option-sub">
												{#if claimingID === peer.id}…{:else}<PlayerName
														player={owner ?? null}
														name={owner?.display_name ?? 'Unknown'}
													/>’s{/if}
											</span>
										</button>
									</li>
								{/each}
							{/if}
						</ul>
					{/if}
				</div>

				{#if speakingAsAssetID != null}
					<!-- Says | Does: how the peer's words read (owner, 2026-12-05). Only while you
					     speak as a peer; it starts on Says and stays as chosen. -->
					<VoiceToggle bind:voice={() => voice, setVoice} />
				{/if}
			</div>
		{/if}

		<div class="compose-row">
			<ComposerField
				bind:this={composer}
				recentIDs={recentNamed}
				bind:value={() => newBody.value, setWords}
				bind:picks={() => picks, setPicks}
				{affix}
				{speakingAsAssetID}
				{currentPlayerID}
				{players}
				{assets}
				scene={activeScene}
				scenePeers={activeScenePeers}
				oninput={onInput}
				onkey={onComposeKey}
			/>
			<!-- Greyed out (the house button's disabled look) until there is something
			     to send: it says "nothing to do yet" without spending the main
			     button's deep gold. It never waits for an earlier message. -->
			<button
				type="button"
				class="action-btn primary send"
				aria-label="Send"
				onmousedown={(e) => e.preventDefault()}
				onclick={send}
				disabled={!newBody.value.trim()}
			>
				<span class="send-glyph"><SendGlyph size={20} /></span>
			</button>
		</div>
	</div>

	<MessageSheet
		open={sheetPost != null}
		onClose={closeSheet}
		heading={sheetHeading}
		text={sheetPost ? shownText(sheetPost) : ''}
		canEdit={sheetRights?.canEdit ?? false}
		canDelete={sheetRights?.canDelete ?? false}
		why={sheetRights?.why ?? null}
		deleting={deletingID != null && deletingID === sheetPostID}
		error={deleteError}
		onEdit={() => sheetPost && startEdit(sheetPost.id)}
		onCopy={copyText}
		onUnread={unreadFromHere}
		onDelete={deleteMessage}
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
	/* ── Panel and header ─────────────────────────────────────────────────── */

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

	/* One line: the column's name (from three columns up), then two halves: the
	   switch on the left and the Tones row on the right. 52px tall like the other
	   two columns' name bars, so the three line up. */
	.panel-header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--layout-column-head);
		padding: 0 var(--space-2);
		border-bottom: 1px solid var(--color-border);
		flex-shrink: 0;
	}

	/* "Hide edits" is a switch, not a checkbox: it is on or off, and it acts at
	   once. The whole label is the 44px tap target. The input is the switch itself
	   (appearance: none) so there is one control, one focus ring, and a screen
	   reader hears "Hide edits, switch, on". */
	.hide-edits-toggle {
		display: flex;
		flex: 1;
		min-width: 0;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--size-tap);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	/* Tones is the closing recap's Laws/Rumors row (StandingsRecap): a mark, the
	   word, the count, then the › that says it opens a sheet. Half the line. The
	   header already draws the rule under both halves, so the row's own hairline
	   goes. */
	.tones-row {
		flex: 1;
		min-width: 0;
		border-bottom: 0;
	}
	.tones-mark {
		display: flex;
		flex: none;
		color: var(--color-text-secondary);
	}
	.tones-word {
		flex: 1;
		min-width: 0;
		font-size: var(--text-body);
		color: var(--color-text);
	}
	/* The dot pins to the word, not to the stretched cell around it. */
	.tones-label {
		position: relative;
		display: inline-block;
	}
	.tones-count {
		font-size: var(--text-body);
		color: var(--color-text-secondary);
	}

	.hide-edits-toggle input {
		appearance: none;
		position: relative;
		flex: none;
		width: 40px;
		height: 24px;
		margin: 0;
		box-sizing: border-box;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-chip);
		background: var(--color-surface);
		cursor: pointer;
	}
	.hide-edits-toggle input::before {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: var(--radius-chip);
		background: var(--color-text-secondary);
		transition: transform 0.15s ease;
	}
	/* On is a pick, so it wears the pick's mark: the bright gold border (the second
	   pixel an inset shadow, so the switch never changes size) and a gold knob. */
	.hide-edits-toggle input:checked {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	.hide-edits-toggle input:checked::before {
		transform: translateX(16px);
		background: var(--color-you);
	}
	.hide-edits-toggle input:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.hide-edits-toggle input::before {
			transition: none;
		}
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

	/* ── Messages ─────────────────────────────────────────────────────────── */

	/* Byline above body (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S1): a
	   side-by-side author/body/time grid crushed prose into a sliver next to
	   long persona bylines at phone width. Prose gets the full column. The byline
	   is the one place a message spends player colour (colour the byline OR a
	   rule, never both), and the shape beside it says the same thing without
	   colour. */
	.message {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		/* A long-press opens the message's sheet, so the browser's own callout menu
		   must not open over it. Text selection is off only while a touch is held
		   (use:longPress sets data-pressing), so reading, copying by selection with a
		   mouse, and a drag to scroll all behave as before. */
		-webkit-touch-callout: none;
	}
	/* data-pressing is set by the action, which the compiler can't see. */
	.message:global([data-pressing]) {
		-webkit-user-select: none;
		user-select: none;
	}

	/* The "⋯": the way into a message's sheet for a mouse and a keyboard, in the
	   time's chip. None on a touch screen (the long-press does it there). The chip is
	   hidden by opacity, not display, so Tab still reaches the button and focus shows
	   it. The chip is short, so the button's 44px tap area reaches up from it, away
	   from the message's own words. */
	.msg-more {
		position: relative;
		align-self: stretch;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		margin-right: calc(-1 * var(--space-2));
		padding: 0;
		border: none;
		border-radius: var(--radius-chip);
		background: none;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.msg-more::before {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: var(--size-tap);
	}
	.msg-more:hover {
		color: var(--color-text);
	}
	.msg-more:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	@media (hover: none) {
		.msg-more {
			display: none;
		}
	}

	/* The quiet shade means "only you can see this so far", so a failed message wears it too
	   (board OM1-11): the words one step down, never by opacity; names keep their colours. */
	.message.unsent .msg-body {
		color: var(--color-text-secondary);
	}
	.message.unsent.table-talk .msg-body {
		color: var(--color-text-faint);
	}
	/* An unsent message's chip holds only the "⋯", which a touch screen has no use for. */
	@media (hover: none) {
		.msg-chip.only-more {
			display: none;
		}
	}

	/* "(edited)": faint, 12px, after the words, for everyone (owner, 2026-12-05). */
	.msg-edited {
		font-size: var(--text-label);
		color: var(--color-text-faint);
		white-space: nowrap;
	}
	/* Where a deleted message was: one quiet line, so the replies around it still make sense. */
	.message.msg-deleted {
		font-size: var(--text-label);
		color: var(--color-text-faint);
		overflow-wrap: anywhere;
		-webkit-touch-callout: default;
	}

	/* Editing in place: the words become a field on the message itself. It is the
	   message box's own field (chat/ComposerField), so it looks and behaves as the
	   box does; "Editing" says what it is, and Cancel (the secondary look) and Save
	   (the main one) end it. */
	.msg-edit {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding-top: var(--space-1);
	}
	.edit-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.edit-label {
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-secondary);
	}
	.edit-field {
		display: flex;
	}
	.edit-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	.edit-actions .action-btn {
		align-self: auto;
	}
	.edit-actions .action-btn[aria-busy='true'] {
		opacity: 0.6;
	}

	.msg-byline {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	/* The speaker's shape and the name it leads: 4px apart (--space-1). The byline's
	   own gap spaces the rest of the line (the borrowed-player tag, a mention). */
	.msg-who {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}

	.msg-author {
		color: var(--player-color, var(--color-accent));
		font-size: var(--text-small);
	}

	.msg-body {
		font-family: var(--font-serif);
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--color-text);
		white-space: pre-wrap;
		word-break: break-word;
	}

	/* A later message in a run (DECISIONS "Chat and the action log", 2026-12-07): no
	   byline, so it sits 4px under the message before it, as a log's run does. */
	.message.continues-speaker {
		margin-top: calc(-1 * var(--space-2));
	}
	/* The speaker's name, for a screen reader alone: the byline that carried it is
	   gone from a run's later messages. Same as PublicRecord's and FormField's. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	/* Inside a scene (Phase 4d) — only meaningful inside a scene container; outside
	   a scene every player post is the plain `.message`, in full colour and size.
	   The story is the point in a scene, so a peer is loud: its name is <AssetName>,
	   italic the way a peer's name reads everywhere else (cards, log lines), in its
	   owner's full colour, which is the byline's own colour. A peer's words are
	   the story, so they are not muted. */
	.message.in-character .msg-author {
		color: var(--player-color, var(--color-accent));
	}

	/* Inside a scene, table-talk is the aside, so it is quieter: a smaller name in
	   a 35% tint of the player's colour into faint (5.4–6.8:1 on the page for every
	   seat colour), and words in secondary text at the small size. The tint is a
	   recipe, not a hex (docs/style/components/chat-feed.md). */
	.message.table-talk .msg-author {
		font-size: var(--text-label);
		color: color-mix(in srgb, var(--player-color, var(--color-accent)) 35%, var(--color-text-faint));
	}
	.message.table-talk .msg-body {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* ── Log lines ────────────────────────────────────────────────────────── */

	.log {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--space-2);
		align-items: baseline;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	/* Important system posts (hierarchy-plan S2): the game's own colour, deep
	   gold. Weight and colour are importance (one job per channel), so there is no
	   rule beside it: a line down the side would collide with a span's own rule.
	   Same `auto 1fr` grid as plain rows, so toggling "Hide edits"
	   never reflows a row's shape, only its colour. The chat tab itself carries no
	   gold for an important event, only the blue dot (Screen anatomy). */
	.log.important {
		color: var(--color-accent);
	}
	/* Trace tier (hierarchy-plan S2): visible only with "Hide edits" off. Faint,
	   so the ledger keeps three legible registers (important, plain, trace)
	   without a fourth size. */
	.log.trace {
		color: var(--color-text-faint);
	}

	/* More room under the button than the 8px over it, so it reads as its own line's: a run of log lines
	   closes up to 4px, which would put it nearer the next one. */
	.roll-see {
		grid-column: 2;
		justify-self: start;
		margin-bottom: var(--space-3);
	}

	/* The family mark's slot (adr/LOG_MARKS_PLAN.md). Sizes the box that
	   LogMark.svelte's svg fills, and carries the colour it strokes with.

	   16px and centred, both measured. `line-height` is never set anywhere in
	   this chain, so Spectral's own hhea metrics decide the row: 21.00px at
	   14px... a 16px mark centred in the row grows it by 0px, where one aligned
	   to the baseline would add 1.50px. Hence centre, not baseline. (Optical
	   centring is also simply what a geometric mark wants; baseline alignment is
	   for letterforms, which is what these no longer are.) War's barbute brings
	   its own colour (BarbuteMark), so this only sets the default. */
	.log-mark {
		display: flex;
		width: 16px;
		height: 16px;
		align-self: center;
		flex-shrink: 0;
		color: var(--color-text-faint);
	}
	.log.important .log-mark {
		color: var(--color-accent);
	}
	/* An asset line's type icon paints itself --color-text (AssetTypeIcon's own rule);
	   in the log slot it takes the slot's faint ink, like every other log mark. */
	.log-mark :global(.type-icon),
	.log-mark :global(.no-asset-glyph) {
		color: inherit;
	}
	/* A join line's shape keeps its 12px (the size it has beside a name) in the
	   middle of the 16px slot, and its own player colour. */
	.log-mark :global(.player-shape) {
		margin: auto;
	}

	/* Player-name and asset-name marks (hierarchy-plan S4). A log body that
	   names a player paints the name in that player's own colour, and one that
	   names an asset sets it in italics. Both come out of renderLogBody as the
	   same classes <PlayerName> and <AssetName> use, and their look is the one
	   shared sheet (shared/inlineText.css, imported above), so there is nothing
	   to style here: this is the log's half of "one definition". Vivid: a log body
	   names a player as themselves, in the full colour. Colour is the whole treatment
	   of a player's name: no weight, no italics. */

	/* A player's own words in a log body (logMarkup.ts wraps each fenced span in
	   .log-quote). They keep the line breaks the player typed, as chat does
	   (.msg-body). Only the quoted words: the app's own log text still wraps as it
	   always has. Set on the span, not the row, so nothing else changes. */
	/* A long unbroken run (a URL) breaks at the edge rather than overflowing a phone
	   column: the same as inlineText.css's names. */
	.log-body :global(.log-quote),
	.note-words :global(.log-quote) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* Timestamp diet (hierarchy-plan S1): per-line times are metadata, not
	   content — hidden until hover (pointer devices) or tap (one row at a
	   time; `show-time` from revealedTimeID), with the full date in the
	   row's `title`.

	   Shown, a time is a small chip raised over the row's top-right edge (owner,
	   2026-12-12). It takes no room, so nothing reflows, and it stands on the row
	   above, never on its own row's words. One recipe for every row; a message's
	   chip also holds its "⋯". */
	.log,
	.ranking-headline {
		position: relative;
	}
	.time-chip {
		position: absolute;
		right: 0;
		bottom: 100%;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--space-5);
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-chip);
		background: var(--color-surface);
		font-size: var(--text-label);
		color: var(--color-text-faint);
		white-space: nowrap;
	}
	/* Hidden: the chip is clipped to nothing, so it is unseen and can't be pressed (it
	   lies over the row above, whose words may be a name), yet Tab still reaches the "⋯".
	   Its time is hidden from a screen reader too. */
	.time-chip {
		clip-path: inset(50%);
	}
	.log-time,
	.msg-time {
		visibility: hidden;
	}
	/* A mouse leaves the row on its way up to the "⋯", so a chip outstays the hover a
	   moment. Over the chip is over the row again, and it stays. */
	@media (hover: hover) {
		.time-chip,
		.msg-time {
			transition:
				clip-path 0s linear 300ms,
				visibility 0s linear 300ms;
		}
		.message:hover .msg-chip,
		.message:hover .msg-time,
		.message:has(:focus-visible) .msg-chip,
		.message:has(:focus-visible) .msg-time,
		.log:hover .log-time,
		.ranking-group:hover .log-time {
			/* Past the chip's top, for the "⋯"'s tap area above it. */
			clip-path: inset(calc(-1 * var(--size-tap)) 0 0);
			visibility: visible;
			transition-delay: 0s;
		}
	}
	.message.show-time .msg-chip,
	.message.show-time .msg-time,
	.log.show-time .log-time {
		clip-path: inset(calc(-1 * var(--size-tap)) 0 0);
		visibility: visible;
		transition-delay: 0s;
	}

	/* Tighter ledger spacing (Phase 3 item 4): a system post immediately
	   following another system post (no divider/player message between them)
	   pulls up toward it, so a run of bookkeeping reads as a compact ledger
	   while player prose keeps the normal, more generous gap. */
	.log.continues-run,
	.ranking-group.continues-run {
		margin-top: calc(-1 * var(--space-2));
	}

	/* ── A Prologue claim ─────────────────────────────────────────────────────
	   One row (chat/ClaimRow), its lines behind the same thin rule a span's lines hang from, with no
	   box. Two claims in a row touch: only the hairline is between them. */
	.claim {
		display: flex;
		flex-direction: column;
	}
	.claim.after-claim {
		margin-top: calc(-1 * var(--space-3));
	}
	/* Open, the line under the row moves to the foot of the claim (tapRow.css). */
	.claim.has-body {
		border-bottom: 1px solid var(--color-border);
	}
	.claim-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-left: var(--space-2);
		padding: var(--space-2) 0 var(--space-3) var(--space-3);
		border-left: 1px solid var(--color-border);
		font-size: var(--text-small);
	}

	/* A claim's entry is a log line whose words are a name or a player's own, with its notes under
	   them. The notes sit in the words' column. */
	.claim-line {
		row-gap: 0;
	}
	.claim-line .log-body {
		color: var(--color-text);
	}
	.claim-line .log-mark {
		color: var(--color-text-secondary);
	}
	/* Gold: what came from the tile (its own asset, the law's or rumor's icon, a title's note sheet).
	   Blue: a take, beside the word "Took". Both in the tile picker's own colours. */
	.claim-line.from-tile .log-body,
	.claim-line.from-tile .log-mark,
	.claim-line.words .log-mark,
	.claim-line.from-title .note-mark {
		color: var(--color-text-gold);
	}
	.claim-line.from-taken .log-body,
	.claim-line.from-taken .log-mark {
		color: var(--color-highlight);
	}
	.claim-line.no-asset .log-body,
	.claim-line.no-asset .log-mark {
		color: var(--color-text-faint);
	}
	.claim-note {
		grid-column: 2;
		display: flex;
		gap: var(--space-2);
		color: var(--color-text-secondary);
	}
	.note-mark {
		display: flex;
		flex: none;
		width: 14px;
		height: 14px;
		margin-top: var(--space-1);
		color: var(--color-text-faint);
	}
	.note-words {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* ── Rankings ─────────────────────────────────────────────────────────── */

	/* A whole EmitRankingUpdated burst (headline + per-category sections +
	   standings) is one group. It is read, not touched, so it gets no box: the
	   headline, then its lines indented under it. */
	.ranking-group {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.ranking-headline {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-accent);
	}
	/* Gold like the headline it leads — `.log-mark`'s faint default targets the
	   mark element directly, so the parent's `color` alone can't reach it. */
	.ranking-headline .log-mark {
		color: var(--color-accent);
	}
	.ranking-category {
		margin: var(--space-2) 0 0;
		font-size: var(--text-label);
		color: var(--color-accent);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.ranking-line {
		padding-left: var(--space-4);
	}
	.ranking-standing {
		padding-left: var(--space-4);
		color: var(--color-text);
	}

	/* ── Folding spans: a plan's resolution, or a scene ───────────────────────
	   A span's header (SpanHeader) is the only thing in it that is pressed. Its
	   lines sit indented behind a thin rule: no card, no fill, no second border.
	   The rule is the --color-border hairline and starts under the header's mark,
	   so it reads as hanging from it. A plan that stages a scene folds into the
	   scene's container, so the two share this. */
	.span {
		display: flex;
		flex-direction: column;
	}

	/* An open span is a disclosure (tapRow.css): the line under the header moves
	   to the foot of the span, so the line marks where the open lines end. The
	   body's hanging rule runs down to it and meets it, so the body takes the
	   foot's breathing room as its own padding rather than leaving a gap. */
	.span.has-body {
		border-bottom: 1px solid var(--color-border);
	}
	.span.has-body > .span-body {
		padding-bottom: var(--space-3);
	}

	.span-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-left: var(--space-2);
		padding: var(--space-3) 0 var(--space-1) var(--space-3);
		border-left: 1px solid var(--color-border);
	}

	.scene-banner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text);
	}
	.scene-banner-mark {
		display: flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-text-faint);
	}

	.scene-prompt {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}

	/* The situation: the scene's first words, in the story's own size and nothing
	   else (no byline, no mark). */
	.scene-opening {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.6;
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* A finished scene's record line, folded under its header and lined up with the
	   header's title (past its 16px mark and the gap after it). */
	.scene-summary {
		margin: 0 0 0 calc(var(--space-4) + var(--space-2));
		padding-bottom: var(--space-3);
		font-size: var(--text-small);
		line-height: 1.45;
		color: var(--color-text-secondary);
		overflow-wrap: anywhere;
	}

	.scene-count {
		color: var(--color-text-faint);
		white-space: nowrap;
	}

	.scene-participants {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* The sentence behind the header's status word: what the plan did, and what
	   comes next and who acts. An ordinary line under the rule, in the log's
	   register. */
	.plan-outcome {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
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

	/* The row aligns to the bottom, so Send stays at the foot of a box that has
	   grown to five lines. */
	.compose-row {
		display: flex;
		gap: var(--space-2);
		align-items: flex-end;
	}

	/* The house main button, a 44px square with the plane in it. It greys out by
	   itself while disabled (actionButton.css), which is how Send reads "nothing to
	   send". While a send is in flight the plane dims in place of a "…". */
	.send {
		flex: none;
		align-self: flex-end;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		height: var(--size-tap);
		min-width: var(--size-tap);
		padding: 0;
	}
	.send-glyph {
		display: flex;
	}

	/* ── Player tag in messages ──────────────────────────────────────────── */
	.msg-player-tag {
		color: var(--color-text-faint);
		font-size: var(--text-label);
	}

	/* ── Says | Does, and what a ping looks like ───────────────────────────── */

	/* A peer's post as a Does: one paragraph. Its name is the peer's, in italics in
	   the owner's colour, running into the words. */
	.msg-does .msg-author {
		font-size: inherit;
	}
	/* The shape is a block everywhere else (it must not add height to a row); inside
	   the paragraph it is a word-sized mark that runs on with the name. */
	.msg-does :global(.player-shape) {
		display: inline-block;
		vertical-align: -1px;
	}

	/* A post that pings you, marked for you alone and always (owner, 2026-12-05):
	   on a raised ground, with a small red dot and "mentions you" at the byline's
	   right. Red as a badge says "something needs you". The ground bleeds a little
	   past the column so the words keep their left edge. */
	.message.mentions-me {
		margin-inline: calc(-1 * var(--space-2));
		padding: var(--space-2);
		background: var(--color-surface);
		border-radius: var(--radius-control);
	}
	.msg-mention {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
		font-size: var(--text-label);
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	.mention-dot {
		width: 8px;
		height: 8px;
		border-radius: var(--radius-dot);
		background: var(--color-danger);
	}

	/* ── "Speaking as" ───────────────────────────────────────────────────── */

	/* The picker, and the Says | Does toggle to its right while you speak as a peer
	   (chat/VoiceToggle). */
	.persona-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.persona-row .persona-bar {
		flex: 0 1 auto;
		min-width: 0;
	}

	.persona-bar {
		position: relative;
		align-self: flex-start;
		max-width: 100%;
	}

	/* A control: neutral border, raised fill, the button corner. Its value takes
	   the speaker's full colour, the owner's for a peer, with no muting: a peer's
	   name is in italics, the way it reads everywhere else, and yourself is upright. */
	.persona-btn {
		--persona-color: var(--player-color, var(--color-accent));
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: 100%;
		min-height: var(--size-tap);
		padding: 0 var(--space-2) 0 var(--space-3);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font: inherit;
		font-size: var(--text-small);
		cursor: pointer;
	}
	.persona-btn:hover {
		border-color: var(--color-border-control-hover);
	}
	.persona-btn:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* A persona's shape and its name, 4px apart (--space-1). In an option the pair
	   takes the row's room, so the tick and the sub-line stay at the row's gap. */
	.persona-who {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}
	.persona-option > .persona-who {
		flex: 1;
	}

	.persona-value {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--persona-color);
		text-align: left;
	}

	/* The list that opens above the control. A layer over the feed, drawn as a
	   raised surface with a control's border; only sheets cast shadows. */
	.persona-menu {
		position: absolute;
		left: 0;
		bottom: calc(100% + var(--space-1));
		min-width: 100%;
		margin: 0;
		padding: var(--space-1);
		list-style: none;
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		z-index: 60;
	}

	.persona-option {
		--persona-color: var(--player-color, var(--color-accent));
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border: none;
		border-radius: var(--radius-control);
		background: none;
		color: var(--persona-color);
		font: inherit;
		font-size: var(--text-small);
		text-align: left;
		cursor: pointer;
	}
	.persona-option:hover {
		background: var(--color-surface-2);
	}
	.persona-option:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	.persona-option-name {
		flex: 1;
		white-space: nowrap;
	}
	/* The part heading: the step sub-heading's look, 12px deep-gold capitals. */
	.persona-part {
		margin: var(--space-2) var(--space-3) var(--space-1);
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-gold);
	}
	.persona-option:disabled {
		cursor: default;
	}
	.persona-option-sub {
		font-size: var(--text-small);
	}
	/* The chosen option wears the pick's tick, in bright gold: the tick says it
	   without colour. */
	.persona-tick {
		display: flex;
		flex: none;
		color: var(--color-you);
	}
</style>
