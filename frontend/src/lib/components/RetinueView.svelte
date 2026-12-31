<!--
  Retinue view for any player. Shows the player's assets as the one asset card
  (AssetCardSelectable): shut to a single row, opening to its marginalia, its
  secrets and a foot row. The same card draws an asset in every picker, so an
  asset looks the same wherever it appears (owner, round 17, 2026-12-01).

  The owner's edits happen in the open card, in place: tap a note to edit it,
  "+ Add a marginalia" and "+ Write a secret" open their field where the line
  was, "✎ Rename" turns the card's name into a field. A secret you may still
  revise (the server's `revisable`) opens in place when tapped, like a note; a
  locked one isn't tappable. Someone else's retinue is the same cards with
  nothing to edit; the eyes say what the viewer can read.

  ONCE THE GAME HAS ENDED nothing in it changes (owner, 2026-12-24: RULINGS, Turns, scenes
  and the record), so your own retinue reads like anyone's: nothing that opens an editor,
  and no at-risk red, since nothing can be broken. An editor already open when the game
  ends stays, with its words, and Save shows the server's refusal in it.

  THE TOP OF THE SHEET, in order (round 18): the title row (the owner's shape
  and the title, with the presence beside it on someone else's sheet); the
  reminders (on your own sheet, a row that opens Profile when your reminders
  can't reach you; on someone else's, a line while the game waits on them); one status line
  ("X/Y leveraged assets", and "Sets next scene" while it is true); the at-risk
  notice (your own sheet only); the rank strip between two lines.

  THE MAIN-CHARACTER SWAP is pick, then commit: "Make main character" on a peer
  opens the current main character's card in its pick-a-note-to-break mode;
  picking a note only selects it, and "Swap main character" commits (a tear can't
  be undone, so it gets two steps, like a war's join).

  The AT-RISK COUNT lives here, not on the player row: a notice at the top
  says how many assets are one tear from destruction and still have a slot to
  fill, in words, for you alone: a warning appears only where the viewer can act
  on it. Anyone else looking at the retinue sees the notes on the cards and no
  red.

  The owner's shape sits beside the title, once, since every card on this
  sheet has the same owner.

  THE BLUE "NEW" DOT (#lib/assets/assetNews; owner, 2026-12-05). A shut card wears it
  on the mark that changed. Opening the card clears those (onCardSeen) and, on
  that opening only, lights each new line at its end: a note added or torn, a
  secret newly the viewer's to read. Shut the card and they're gone. A change
  that lands while the card is open joins the lit lines and is cleared at once,
  since it is on screen. The retinue is the only place these dots are drawn.
-->
<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import HelpMark from './HelpMark.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/rankStrip.css';
	import '#lib/components/shared/statusText.css';
	import RankChip from '#lib/components/shared/RankChip.svelte';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/subHeading.css';
	import '#lib/components/shared/cardLines.css';
	import '#lib/components/shared/tapRow.css';
	import {
		addMarginalia,
		updateMarginalia,
		updateAsset,
		writeSecret,
		reviseSecret,
		getAssetSuggestions,
	} from '#lib/api/index.js';
	import type {
		Asset,
		Player,
		PresenceMember,
		PlayerActivity,
		Marginalium,
		Secret,
		Ranking,
		RowState,
		GamePhase,
	} from '#lib/api/index.js';
	import { lastActiveLabel, reminderLine, activityFor } from '#lib/players/playerActivity.js';
	import { isNeedlesslyAtRisk } from '#lib/assets/assetRisk.js';
	import { addBlockedReason, MAX_MARGINALIA } from '#lib/prologue/marginaliaCap.js';
	import { atRiskCountByPlayer } from '#lib/table/tableHeader.js';
	import { knownCount, hiddenCount } from '#lib/assets/secretCounts.js';
	import { playerColor } from '#lib/players/playerColor.js';
	import {
		mainCharacterOffered,
		mainCharacterSwapOpen,
		mcSwapStale,
		MAIN_CHARACTER_SWAP_CLOSED,
	} from '#lib/assets/mainCharacterSwap.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AssetCardSelectable from './AssetCardSelectable.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import {
		cardMarks,
		lineMarks,
		mergeLines,
		newsForAsset,
		NO_LINES,
		type AssetNewsItem,
		type LineMarks,
	} from '#lib/assets/assetNews.js';
	import SuggestionPicker from './SuggestionPicker.svelte';
	import LogMark from './LogMark.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import InControl from '#lib/components/shared/InControl.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import StarMark from '#lib/components/shared/StarMark.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import { useSavedText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let {
		playerId,
		players,
		members,
		playerActivity = [],
		assets,
		secrets = [],
		rankings = [],
		viewerPlayerId,
		focusPlayerId = null,
		isWaitedOn = false,
		rowState = null,
		onSecretsChanged,
		onMarginaliaAdded,
		assetNews = [],
		onCardSeen,
		prologueRound = null,
		phase = null,
		revisableUntil = null,
	}: {
		playerId: number;
		players: Player[];
		members: PresenceMember[];
		/** Durable presence + reminder reachability per seat. Empty until the
		    state fetch lands, which just means the status line reads from live
		    socket presence alone. */
		playerActivity?: PlayerActivity[];
		assets: Asset[];
		secrets?: Secret[];
		rankings?: Ranking[];
		viewerPlayerId: number | null;
		/** The player currently holding focus (their turn). Surfaced as a badge,
		    visible to all viewers, on that player's retinue. */
		focusPlayerId?: number | null;
		/** True when the game is waiting on this player. Gates the reminder
		    line: whether a ping can reach someone only changes what anyone
		    would *do* while they owe the table a move, and a permanent
		    "reminders on" label on every seat is noise. */
		isWaitedOn?: boolean;
		/** The table's row state. It decides only whether "Make main character"
		    may replace a main character (mainCharacterSwap.ts); without it the
		    window reads as shut. */
		rowState?: RowState | null;
		/** Called after the viewer writes a secret so the parent can refetch. */
		onSecretsChanged?: () => void;
		/** A marginalia the player added, as the server answered it: put on the asset at once, for a
		 *  phone that missed the live event. */
		onMarginaliaAdded?: (assetID: number, marginalia: Marginalium) => void;
		/** The viewer's unseen asset changes (#lib/assets/assetNews). Empty draws no dots. */
		assetNews?: AssetNewsItem[];
		/** A card with news on it is open: clear its news, and return what was
		 *  cleared so its lines can wear the dot on this opening. */
		onCardSeen?: (assetID: number) => AssetNewsItem[];
		/** The open round while the Prologue's claims are open, null otherwise. A card asset keeps room
		 *  for the takes still possible, so its "+" is blocked until the cap rises (marginaliaCap.ts). */
		prologueRound?: number | null;
		/** The game's phase. "Make main character" is offered in the Main Event and the Shake-Up
		 *  (mainCharacterSwap.ts), so this, not `prologueRound` (null at the Prologue's closing
		 *  step too), is what hides it; unknown reads as not yet. At `ended` nothing is offered
		 *  that would change the game. */
		phase?: GamePhase | null;
		/** Until when a secret written now can be revised, as the server words it ("Row 3");
		 *  null states no limit. */
		revisableUntil?: string | null;
	} = $props();

	function rankFor(category: 'power' | 'knowledge' | 'esteem'): number | null {
		const r = rankings.find((r) => r.category === category && r.player_id === playerId);
		return r ? r.rank : null;
	}
	const playerRanks = $derived({
		power: rankFor('power'),
		knowledge: rankFor('knowledge'),
		esteem: rankFor('esteem'),
	});
	// The tracks this sheet shows, each as a rank chip (RankChip) for the sheet's
	// player. A rank is drawn only as the chip: no second number beside it.
	const rankChips = $derived(
		(['power', 'knowledge', 'esteem'] as const).flatMap((category) => {
			const rank = playerRanks[category];
			return rank == null ? [] : [{ category, rank }];
		}),
	);

	const player = $derived(players.find((p) => p.id === playerId) ?? null);
	const presence = $derived(members.find((m) => m.id === playerId) ?? null);
	const isSelf = $derived(viewerPlayerId === playerId);
	// The game has ended (the header comment): the server refuses every change.
	const sealed = $derived(phase === 'ended');

	// ── Presence & reminder lines ─────────────────────────────────────────────
	// `now` is captured once when the sheet opens rather than ticking: these are
	// hour-and-day buckets, and the sheet is a transient overlay, so a live
	// timer would burn a re-render a second to change nothing.
	const now = Date.now();
	const activity = $derived(activityFor(playerActivity, playerId));
	const presenceLabel = $derived(
		lastActiveLabel({ lastActiveAt: activity?.last_active_at ?? null, online: presence?.online ?? false }, now),
	);
	// Someone else's reminders show only while the table waits on them: a
	// permanent "reminders on" label on every seat is noise. Your own are a
	// warning only when they cannot reach you (off, or no device), and then
	// whether or not the game waits on you, because Profile is where you fix
	// it. A warning appears only where the viewer can act on it, and on your
	// own sheet you can. "Exhausted" is left out though Profile can restart
	// those: on your own sheet you are already at the table (DECISIONS, the
	// Help panel).
	const ownRemindersCantReach = $derived(
		isSelf && activity != null && (activity.reminder === 'off' || activity.reminder === 'no_device'),
	);
	const reminder = $derived(
		isWaitedOn && !isSelf && activity
			? reminderLine(
					{
						reminder: activity.reminder,
						muted: activity.reminder_muted,
						reminderDueAt: activity.reminder_due_at,
						lastSentAt: activity.last_sent_at,
					},
					now,
				)
			: null,
	);
	const isFocusPlayer = $derived(focusPlayerId != null && focusPlayerId === playerId);

	// Live assets only. Every count, MC-swap, and at-risk computation below
	// reads from this, so destroyed assets never affect gameplay-facing state.
	const ownedAssets = $derived(assets.filter((a) => a.owner_id === playerId && !a.is_destroyed));

	// Destroyed assets, grouped to the bottom of the list as read-only
	// "tombstone" cards. Purely visual — they feed nothing but the render loop.
	const destroyedAssets = $derived(
		assets
			.filter((a) => a.owner_id === playerId && a.is_destroyed)
			.sort((a, b) => (a.destroyed_at ?? '').localeCompare(b.destroyed_at ?? '')),
	);

	// Render order: live assets first (created order), then tombstones.
	const displayAssets = $derived([...ownedAssets, ...destroyedAssets]);

	// X of Y: leveraged live assets out of all live assets, so Y − X is the free
	// dice (round 18). Destroyed assets count in neither.
	const leveragedCount = $derived(ownedAssets.filter((a) => a.is_leveraged).length);

	// How many live assets are needlessly at risk: one tear from destruction
	// with a slot still free to fill (see isNeedlesslyAtRisk). This is where the
	// player row's old count went, and it comes from the same helper the row
	// used (atRiskCountByPlayer, which skips destroyed assets), so the two
	// can't disagree.
	const atRiskCount = $derived(atRiskCountByPlayer(ownedAssets).get(playerId) ?? 0);

	// Which cards are open. A card the user never touched is shut; the swap opens
	// the main character's card and shuts the peer's.
	let openState = $state<Record<number, boolean>>({});

	// ── The blue "new" dot (#lib/assets/assetNews) ─────────────────────────────────
	// The lines lit on each card's current opening. A card that shuts loses its
	// lines; one that opens again starts with none (its news was cleared the
	// first time). Watching openState, not the card's own toggle, so the swap's
	// opening of the main character's card counts as an opening too.
	let openedLines = $state<Record<number, LineMarks>>({});
	let wasOpen = new Set<number>();
	$effect(() => {
		const nowOpen = new Set(
			Object.entries(openState)
				.filter(([, v]) => v)
				.map(([k]) => Number(k)),
		);
		const news = assetNews;
		untrack(() => {
			let next = openedLines;
			const set = (id: number, lines: LineMarks | undefined) => {
				if (next === openedLines) next = { ...openedLines };
				if (lines) next[id] = lines;
				else delete next[id];
			};
			for (const id of wasOpen) if (!nowOpen.has(id) && id in next) set(id, undefined);
			for (const id of nowOpen) {
				if (!wasOpen.has(id) && id in next) set(id, undefined);
				if (newsForAsset(news, id).length === 0) continue;
				const cleared = onCardSeen?.(id) ?? [];
				set(id, mergeLines(next[id] ?? NO_LINES, lineMarks(cleared)));
			}
			wasOpen = nowOpen;
			if (next !== openedLines) openedLines = next;
		});
	});

	// "them" for a person, "it" for a thing: the same words the at-risk notice and
	// the swap's last-note warning use.
	function pronoun(asset: Asset): string {
		return asset.asset_type === 'peer' ? 'them' : 'it';
	}

	// ── Add / edit marginalia (owner only) ──────────────────────────────────
	// One editor at a time, drawn in the open card where the line is.
	// editingNoteID === null → adding a new note; otherwise editing that note.
	// A note is found by its id, not its slot, so the editor stays attached to the
	// same note if the list changes under it.
	let editingAssetId = $state<number | null>(null);
	let editingNoteID = $state<number | null>(null);
	// What is in the open editor, saved per asset or note (lib/savedText). An untouched edit
	// follows the note.
	const draftText = useSavedText(
		() =>
			editingAssetId == null
				? null
				: editingNoteID == null
					? `game:addnote:${editingAssetId}`
					: `game:note:${editingNoteID}`,
		() => assets.find((a) => a.id === editingAssetId)?.marginalia.find((n) => n.id === editingNoteID)?.text ?? '',
	);
	let saving = $state(false);
	let editError = $state<string | null>(null);

	// Type-keyed marginalia suggestions, fetched when the add editor opens and
	// refetched by the picker's reroll button.
	let addSuggestions = $state<string[]>([]);
	let suggestionsLoading = $state(false);
	let addRerolling = $state(false);

	async function loadAddSuggestions(asset: Asset) {
		try {
			const res = await getAssetSuggestions(asset.game_id, asset.asset_type, 'marginalia');
			// Ignore if the editor was closed or moved on while we were loading.
			if (editingAssetId === asset.id && editingNoteID == null) {
				addSuggestions = res.suggestions;
			}
		} catch {
			// Leave the existing pool alone — clearing it collapses the example
			// row and takes the reroll button with it, permanently.
		}
	}

	async function startAdd(asset: Asset) {
		editingAssetId = asset.id;
		editingNoteID = null;
		editError = null;
		addSuggestions = [];
		suggestionsLoading = true;
		try {
			await loadAddSuggestions(asset);
		} finally {
			if (editingAssetId === asset.id) suggestionsLoading = false;
		}
	}

	async function rerollAddSuggestions(asset: Asset) {
		addRerolling = true;
		try {
			await loadAddSuggestions(asset);
		} finally {
			addRerolling = false;
		}
	}

	function startEdit(asset: Asset, m: Marginalium) {
		// Opened afresh: words saved against a note that has changed since are not offered.
		if (editingNoteID !== m.id) draftText.reset();
		editingAssetId = asset.id;
		editingNoteID = m.id;
		editError = null;
	}

	function closeEdit() {
		editingAssetId = null;
		editingNoteID = null;
		editError = null;
	}
	/** Cancel throws the words away. */
	function cancelEdit() {
		draftText.clear();
		closeEdit();
	}

	/**
	 * The note an editor is attached to, read live from the asset. When another
	 * player's break tears it (or the asset is destroyed) while you are typing, the
	 * field does NOT close: it stays with your words in it, says what happened
	 * and refuses to save (the server refuses a torn note too), so your text is
	 * never thrown away silently. Cancel is yours to press.
	 */
	function editedNoteLost(asset: Asset): boolean {
		if (editingNoteID == null) return false;
		const m = asset.marginalia.find((n) => n.id === editingNoteID);
		return asset.is_destroyed || !m || m.is_torn;
	}

	async function saveEdit(asset: Asset) {
		const text = draftText.value.trim();
		if (editingAssetId !== asset.id || !text || saving || editedNoteLost(asset)) return;
		saving = true;
		editError = null;
		const sent = draftText.sending();
		try {
			if (editingNoteID == null) {
				// The draft's send key: a tap after a lost answer is the same request, answered with
				// the marginalia the first one made (SavedText.sendKey).
				const { marginalia } = await addMarginalia(asset.id, text, draftText.sendKey());
				onMarginaliaAdded?.(asset.id, marginalia);
			} else {
				const m = asset.marginalia.find((n) => n.id === editingNoteID);
				if (!m) return;
				await updateMarginalia(asset.id, m.position, text);
			}
			// WS events (MarginaliaAdded / MarginaliaUpdated) update the asset prop.
			sent();
			closeEdit();
		} catch (e) {
			editError = e instanceof Error ? e.message : 'Could not save.';
		} finally {
			saving = false;
		}
	}

	// ── Rename asset (owner only) ───────────────────────────────────────────
	// The card's name becomes a field; Cancel and Save sit under it. Nothing saves
	// on blur: tapping Cancel would blur the field first and save what you meant
	// to abandon.
	let renamingAssetId = $state<number | null>(null);
	const renameDraft = useSavedText(
		() => (renamingAssetId == null ? null : `game:rename:${renamingAssetId}`),
		() => assets.find((a) => a.id === renamingAssetId)?.name ?? '',
	);
	let renameSaving = $state(false);
	let renameError = $state<string | null>(null);

	function startRename(asset: Asset) {
		if (renamingAssetId !== asset.id) renameDraft.reset();
		renamingAssetId = asset.id;
		renameError = null;
	}

	function closeRename() {
		renamingAssetId = null;
		renameError = null;
	}
	function cancelRename() {
		renameDraft.clear();
		closeRename();
	}

	async function saveRename(asset: Asset) {
		const text = renameDraft.value.trim();
		if (renamingAssetId !== asset.id || !text || renameSaving) return;
		if (text === asset.name) {
			cancelRename();
			return;
		}
		renameSaving = true;
		renameError = null;
		const sent = renameDraft.sending();
		try {
			await updateAsset(asset.id, { name: text });
			sent();
			closeRename();
		} catch (e) {
			renameError = e instanceof Error ? e.message : 'Could not rename.';
		} finally {
			renameSaving = false;
		}
	}

	// ── Make main character (owner, peers only) ─────────────────────────────
	// Pick, then commit. "Make main character" on a peer opens the current main
	// character's card in its pick-a-note-to-break mode and shuts the peer's.
	// Picking a note only selects it; "Swap main character" tears it and makes the
	// swap in one request. Outside the window (mainCharacterSwap.ts) the foot
	// states the rule instead.
	let mcSwapTo = $state<number | null>(null); // new MC asset id (target of swap)
	let mcSwapFrom = $state<number | null>(null); // the MC it began from (the card in pick mode)
	let mcSwapPick = $state<number | null>(null); // the marginalia id picked to tear
	let mcSwapSaving = $state(false);
	let mcSwapError = $state<string | null>(null);

	const currentMC = $derived(ownedAssets.find((a) => a.is_main_character) ?? null);
	// The peer whose button was pressed while the window is shut: its foot shows
	// the one line. A player with no main character is the forced replacement,
	// which is a separate gate and never shut.
	let mcClosedFor = $state<number | null>(null);
	// The peer whose direct swap (no note to tear) the server refused: the error
	// shows in its foot, since the picker that carries mcSwapError isn't open.
	let mcErrorFor = $state<number | null>(null);
	const mcSwapTarget = $derived(ownedAssets.find((a) => a.id === mcSwapTo) ?? null);
	const mcSwapNote = $derived(currentMC?.marginalia.find((m) => m.id === mcSwapPick && !m.is_torn) ?? null);
	// The tear is the former main character's last note: it destroys them.
	const mcSwapDestroys = $derived(currentMC != null && currentMC.marginalia.filter((m) => !m.is_torn).length === 1);

	function cancelMcSwap() {
		mcClosedFor = null;
		mcErrorFor = null;
		mcSwapTo = null;
		mcSwapFrom = null;
		mcSwapPick = null;
		mcSwapSaving = false;
		mcSwapError = null;
	}

	/** Opens the main character's card and brings it into view. */
	async function showMcCard(mc: Asset, target: Asset) {
		openState[target.id] = false;
		openState[mc.id] = true;
		await tick();
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		document.getElementById(`asset-card-${mc.id}`)?.scrollIntoView({
			block: 'nearest',
			behavior: reduce ? 'auto' : 'smooth',
		});
	}

	async function startMcSwap(target: Asset) {
		if (mcSwapSaving || editingBusy) return;
		mcSwapError = null;
		mcErrorFor = null;
		if (currentMC && !mainCharacterSwapOpen(rowState)) {
			mcClosedFor = mcClosedFor === target.id ? null : target.id;
			return;
		}
		// Edge case: no current MC, or current MC has no untorn marginalia → no
		// note to pick, so there is nothing to commit in two steps: fire directly.
		const old = currentMC;
		const untorn = old ? old.marginalia.filter((m) => !m.is_torn) : [];
		if (!old || untorn.length === 0) {
			mcSwapSaving = true;
			try {
				// Not marked as a move, on purpose, though it can end the choice step: this is a sheet over Play.
				await updateAsset(target.id, { is_main_character: true });
				cancelMcSwap();
			} catch (e) {
				mcSwapError = e instanceof Error ? e.message : 'Could not set main character.';
				mcErrorFor = target.id;
				mcSwapSaving = false;
			}
			return;
		}
		mcSwapTo = target.id;
		mcSwapFrom = old.id;
		mcSwapPick = null;
		await showMcCard(old, target);
	}

	function pickSwapNote(marginaliaID: number) {
		if (mcSwapSaving) return;
		mcSwapPick = mcSwapPick === marginaliaID ? null : marginaliaID;
	}

	// The commit. `mcSwapSaving` is set before the first await, so a second tap
	// that lands before the first request returns is dropped here (and the button
	// is disabled), never sent: one tap tears one note.
	async function confirmMcSwap() {
		if (mcSwapTo == null || mcSwapSaving || mcSwapNote == null) return;
		mcSwapSaving = true;
		mcSwapError = null;
		try {
			await updateAsset(mcSwapTo, { is_main_character: true, tear_position: mcSwapNote.position });
			cancelMcSwap();
		} catch (e) {
			mcSwapError = e instanceof Error ? e.message : 'Could not swap main character.';
			mcSwapSaving = false;
		}
	}

	// ── Secrets (any viewer, any asset) ─────────────────────────────────────
	let writingSecretFor = $state<number | null>(null);
	const newSecretText = useSavedText(() => (writingSecretFor == null ? null : `game:secret:${writingSecretFor}`));
	let secretSaving = $state(false);
	let secretError = $state<string | null>(null);

	function secretsForAsset(assetId: number): Secret[] {
		return secrets.filter((s) => s.asset_id === assetId);
	}

	// Secrets that exist on the asset but whose content this viewer can't read:
	// the public total minus the ones they can see.
	function hiddenSecretsFor(asset: Asset): number {
		return hiddenCount(asset, knownCount(secrets, asset.id));
	}

	function startSecret(assetId: number) {
		writingSecretFor = assetId;
		secretError = null;
	}

	function closeSecret() {
		writingSecretFor = null;
		secretError = null;
	}
	function cancelSecret() {
		newSecretText.clear();
		closeSecret();
	}

	async function saveSecret(asset: Asset) {
		const text = newSecretText.value.trim();
		if (!text || secretSaving) return;
		secretSaving = true;
		secretError = null;
		const sent = newSecretText.sending();
		try {
			// The draft's send key, as for a marginalia: the second tap writes nothing new.
			await writeSecret(asset.id, text, newSecretText.sendKey());
			sent();
			closeSecret();
			onSecretsChanged?.();
		} catch (e) {
			secretError = e instanceof Error ? e.message : 'Could not write secret.';
		} finally {
			secretSaving = false;
		}
	}

	// ── Revise a secret (its writer, while the server says so) ──────────────
	// The line opens in place, like a note's. The conditions are the server's (owner,
	// 2026-12-12): the client is only told `revisable`. A save that arrives after the secret
	// has locked is refused with the reason, and the words stay in the field, so the field
	// doesn't close itself when `revisable` goes false under it.
	let revisingSecretID = $state<number | null>(null);
	// Opens holding the secret's text, and words saved against an older text aren't offered.
	const revisedText = useSavedText(
		() => (revisingSecretID == null ? null : `game:revise-secret:${revisingSecretID}`),
		() => secrets.find((s) => s.id === revisingSecretID)?.text ?? '',
	);
	let revisionSaving = $state(false);
	let revisionError = $state<string | null>(null);

	function startRevise(secret: Secret) {
		if (revisionSaving) return;
		if (revisingSecretID !== secret.id) revisedText.reset();
		revisingSecretID = secret.id;
		revisionError = null;
	}

	function closeRevise() {
		revisingSecretID = null;
		revisionError = null;
	}
	function cancelRevise() {
		revisedText.clear();
		closeRevise();
	}

	async function saveRevision(secret: Secret) {
		const text = revisedText.value.trim();
		if (revisingSecretID !== secret.id || !text || revisionSaving) return;
		if (text === secret.text) {
			cancelRevise();
			return;
		}
		revisionSaving = true;
		revisionError = null;
		const sent = revisedText.sending();
		try {
			await reviseSecret(secret.asset_id, secret.id, text);
			sent();
			closeRevise();
			onSecretsChanged?.();
		} catch (e) {
			revisionError = e instanceof Error ? e.message : 'Could not revise secret.';
		} finally {
			revisionSaving = false;
		}
	}

	// Nothing may be mid-edit when a swap starts: the main character's card turns
	// into the pick-a-note card, which has no room for an editor, and closing the
	// editor would drop what was typed. So the buttons that start a swap are off
	// while any field is open (editingBusy), and this is the same check in code.
	const editingBusy = $derived(
		editingAssetId != null || renamingAssetId != null || writingSecretFor != null || revisingSecretID != null,
	);

	// A swap whose main character was destroyed or changed under it (another
	// player's break, another tab) is cancelled: no card is in pick mode any more,
	// so nothing on screen would end it. A pick still open when the game ends is
	// cancelled too: it holds no words to keep.
	$effect(() => {
		if (sealed || mcSwapStale({ to: mcSwapTo, from: mcSwapFrom }, ownedAssets)) cancelMcSwap();
	});

	// Reset edit state when the player being viewed changes.
	$effect(() => {
		void playerId;
		// Closed, not cancelled: what was typed stays saved.
		closeEdit();
		closeRename();
		cancelMcSwap();
		closeSecret();
		closeRevise();
		openState = {};
	});

	// Escape in an editor cancels the editor only: RetinueSheet listens on the
	// window and would close the whole sheet (and the words typed) as well, so
	// each handler below stops the key here.

	// Action: focus the textarea when it mounts (replaces autofocus attribute,
	// which Svelte's a11y rules discourage).
	function focusOnMount(node: HTMLElement) {
		node.focus();
	}
</script>

<div class="retinue-view">
	{#if player}
		<header class="retinue-header">
			<!-- The title row: the shape and the title, then (someone else's sheet)
			     their presence beside it, wrapping under it when there is no room.
			     Your own sheet shows none: it always said "here now". -->
			<div class="title-row">
				<div class="title-line">
					<h2 class="sheet-title">
						<!-- Whose retinue: their shape, in their colour. The name is right
					     beside it, so the shape is decoration. -->
						<PlayerShape {player} size={16} />
						<span class="title-text">
							{#if isSelf}Your Retinue{:else}<PlayerName {player} />'s Retinue{/if}
						</span>
					</h2>
					<!-- On your own retinue's title only (owner, 2026-12-11): beside "<name>'s Retinue" it
					     pushed the presence onto a second line and put two glyphs side by side. What a
					     retinue is, is the Assets tab. Beside the heading, not in it, so its words stay the
					     title. 44×44: the title is 44px tall and the box fits it. -->
					{#if isSelf}<HelpMark tab="assets" topic="assets" />{/if}
				</div>
				{#if !isSelf}
					<p class="presence">
						<span class={['dot', { online: presence?.online }]}></span>
						<span class="status">{presenceLabel}</span>
					</p>
				{/if}
			</div>
			{#if ownRemindersCantReach}
				<!-- Your own reminders can't reach you: the warning row, which opens
				     Profile at its Notifications section, where you turn them on. It
				     is a tappable row (tapRow.css) with the arrow, since it opens
				     something elsewhere. The words are the warning orange, with the
				     warning mark first, on one line. -->
				<a class="tap-row reminder-row" href={resolve('/profile#notifications')}>
					<span class="reminder-words">
						<ToneMark tone="warning" size={16} />
						<span class="reminder-text">Reminders are off. Enable in your Profile</span>
					</span>
					<RowMark kind="arrow" />
				</a>
			{/if}
			{#if reminder}
				{#if reminder.unreachable}
					<Notice tone="warning">{reminder.text}</Notice>
				{:else}
					<p class="reminder-line">
						{#if reminder.bell}<BellGlyph size={14} struck={reminder.bell === 'struck'} />{/if}
						{reminder.text}
					</p>
				{/if}
			{/if}
			<!-- One status line: the leveraged count (always, even at 0) and, on the
			     right, "Sets next scene" while it is true. Grey with a grey die at 0,
			     orange from 1, as the die on a card is orange only while leveraged. -->
			<p class="header-status">
				<span
					class={['status-word', { 'lev-word': leveragedCount > 0 }]}
					title={`${leveragedCount} of ${ownedAssets.length} assets leveraged: spent for a roll until refreshed`}
				>
					<DieMark size={14} />{leveragedCount}/{ownedAssets.length} leveraged assets
				</span>
				{#if isFocusPlayer}
					<span
						class="status-word sets-next"
						title="Focus player: they'll set the next scene and then prepare another plan"
					>
						Sets next scene
					</span>
				{/if}
			</p>
			{#if atRiskCount > 0 && isSelf && !sealed}
				<!-- The at-risk count, for the owner only: the warning appears only
				     where the viewer can act on it. Red is "something could be lost";
				     the words say it too. The tear is the house mark for a note about
				     to go. Others see the facts on the cards, not this line. -->
				<Notice tone="danger">
					{#snippet mark()}<LogMark family="tear" />{/snippet}
					{atRiskCount}
					{atRiskCount === 1 ? 'asset needs' : 'assets need'} marginalia. One break could destroy {atRiskCount === 1
						? 'it'
						: 'them'}.
				</Notice>
			{/if}
		</header>

		{#if rankChips.length > 0}
			<!-- One chip per track, in the sheet's player's colour (not the viewer's), so
			     whose ranks these are reads the same on every sheet. -->
			<section class="rank-strip rank-strip-labelled" aria-label="Rankings">
				<span class="rank-head">
					<span class="rank-glyph" aria-hidden="true"><LogMark family="ranking" /></span>
					<span class="rank-label">Rank</span>
				</span>
				{#each rankChips as chip (chip.category)}
					<RankChip {players} playerID={playerId} category={chip.category} rank={chip.rank} />
				{/each}
			</section>
		{/if}

		{#if displayAssets.length === 0}
			<p class="empty-note">No assets yet.</p>
		{:else}
			<ul class="asset-grid">
				{#each displayAssets as asset (asset.id)}
					<!-- A destroyed asset is a read-only tombstone: nothing to edit
					     (canEdit), faint words, "Destroyed" under the name. It affects
					     no counts. -->
					{const dead = $derived(asset.is_destroyed)}
					{const canEdit = $derived(isSelf && !dead && !sealed)}
					{const isSwapCard = $derived(mcSwapTo != null && currentMC?.id === asset.id)}
					{const renaming = $derived(renamingAssetId === asset.id)}
					{const editedHere = $derived(editingAssetId === asset.id)}
					{const known = $derived(secretsForAsset(asset.id))}
					{const revisedHere = $derived(known.some((s) => s.id === revisingSecretID))}
					{const writingHere = $derived(writingSecretFor === asset.id && !dead)}
					{const hiddenSecrets = $derived(hiddenSecretsFor(asset))}
					<!-- Room kept on a card asset for the takes still possible: its "+" stands, blocked, and says
					     when it opens. Full is full (four): no "+" at all. -->
					{const addBlocked = $derived(canEdit && !isSwapCard ? addBlockedReason(asset, prologueRound) : null)}
					{const canAdd = $derived(canEdit && asset.marginalia.length < MAX_MARGINALIA && addBlocked == null)}
					{const lines = $derived(openedLines[asset.id] ?? NO_LINES)}

					<!-- The note being edited, in place of its line. -->
					{#snippet noteEditor(_m: Marginalium)}
						<div class="editor">
							<RecordField left>
								<textarea
									class="editor-input"
									placeholder="Write a marginalia…"
									bind:value={draftText.value}
									disabled={saving}
									rows={3}
									maxlength={TEXT_LIMITS.MARGINALIA}
									onkeydown={(e) => {
										if (e.key === 'Escape') {
											e.preventDefault();
											e.stopPropagation();
											cancelEdit();
										} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
											e.preventDefault();
											void saveEdit(asset); /* catches its own errors */
										}
									}}
									{@attach fromAction(focusOnMount)}></textarea>
							</RecordField>
							{#if editedNoteLost(asset)}
								<!-- Torn (or destroyed) under you: the words stay in the field,
								     so copy them before you cancel. -->
								<Notice tone="danger" live>
									{#snippet mark()}<LogMark family="tear" />{/snippet}
									This note was torn while you were editing it, so it can't be saved. Your words are still here.
								</Notice>
							{/if}
							{#if editError}<ErrorText message={editError} />{/if}
							<div class="editor-actions">
								<button type="button" class="action-btn secondary" onclick={cancelEdit} disabled={saving}>
									Cancel
								</button>
								<button
									type="button"
									class="action-btn primary"
									onclick={() => saveEdit(asset)}
									disabled={saving || !draftText.value.trim() || editedNoteLost(asset)}
								>
									{saving ? '…' : 'Save'}
								</button>
							</div>
						</div>
					{/snippet}

					<!-- After the notes: the line that adds one (red when one break could
					     destroy the asset), or the field in its place. -->
					{#snippet afterNotes()}
						{#if editedHere && editingNoteID == null}
							<li class="card-line editing">
								<div class="editor">
									<RecordField left>
										<SuggestionPicker
											suggestions={addSuggestions}
											bind:value={draftText.value}
											loading={suggestionsLoading}
											placeholder="Write a marginalia…"
											multiline
											onReroll={() => rerollAddSuggestions(asset)}
											rerolling={addRerolling}
											disabled={saving}
										/>
									</RecordField>
									{#if editedNoteLost(asset) || asset.is_destroyed}
										<Notice tone="danger" live>
											{#snippet mark()}<LogMark family="tear" />{/snippet}
											This asset was destroyed while you were writing, so the note can't be saved. Your words are still here.
										</Notice>
									{/if}
									{#if editError}<ErrorText message={editError} />{/if}
									<div class="editor-actions">
										<button type="button" class="action-btn secondary" onclick={cancelEdit} disabled={saving}>
											Cancel
										</button>
										<button
											type="button"
											class="action-btn primary"
											onclick={() => saveEdit(asset)}
											disabled={saving || !draftText.value.trim() || asset.is_destroyed}
										>
											{saving ? '…' : 'Save'}
										</button>
									</div>
								</div>
							</li>
						{:else if addBlocked}
							<li class="card-line add blocked">
								<!-- A disabled button, not a bare span: assistive tech announces it with its reason. -->
								<span class="card-line-btn" role="button" tabindex="0" aria-disabled="true" aria-label={addBlocked}>
									<span class="card-line-glyph" aria-hidden="true">+</span>
									{addBlocked}
								</span>
							</li>
						{:else if canAdd}
							{const risky = $derived(isNeedlesslyAtRisk(asset))}
							<li class={['card-line add', { 'at-risk': risky }]}>
								<button type="button" class="card-line-btn" onclick={() => startAdd(asset)}>
									<span class="card-line-glyph" aria-hidden="true">+</span>
									{risky ? `Add a marginalia — one break could destroy ${pronoun(asset)}` : 'Add a marginalia'}
								</button>
							</li>
						{/if}
					{/snippet}

					<!-- Above the notes: the swap's instructions, or a rename's buttons. -->
					{#snippet lead()}
						{#if renaming}
							{#if renameError}<ErrorText message={renameError} />{/if}
							<div class="editor-actions rename-actions">
								<button type="button" class="action-btn secondary" onclick={cancelRename} disabled={renameSaving}>
									Cancel
								</button>
								<button
									type="button"
									class="action-btn primary"
									onclick={() => saveRename(asset)}
									disabled={renameSaving || !renameDraft.value.trim()}
								>
									{renameSaving ? '…' : 'Save'}
								</button>
							</div>
						{:else if isSwapCard}
							<p class="swap-intro">
								Make <i>{mcSwapTarget?.name ?? 'this peer'}</i> your main character.
								<i>{asset.name}</i> is broken: pick the note to tear.
							</p>
							{#if mcSwapDestroys}
								<!-- The last note: the tear destroys them. Red, with the tear mark
								     the at-risk notice uses (R13-21). -->
								<Notice tone="danger">
									{#snippet mark()}<LogMark family="tear" />{/snippet}
									This is the last note on <i>{asset.name}</i>: tearing it destroys them.
								</Notice>
							{/if}
						{/if}
					{/snippet}

					<!-- The card's name, as a field, while renaming. -->
					{#snippet nameEditor()}
						<input
							class="rename-input"
							type="text"
							aria-label={`Rename ${asset.name}`}
							bind:value={renameDraft.value}
							disabled={renameSaving}
							maxlength={TEXT_LIMITS.NAME}
							onkeydown={(e) => {
								if (e.key === 'Escape') {
									e.preventDefault();
									e.stopPropagation();
									cancelRename();
								} else if (e.key === 'Enter') {
									e.preventDefault();
									void saveRename(asset); /* catches its own errors */
								}
							}}
							{@attach fromAction(focusOnMount)}
						/>
					{/snippet}

					<!-- One secret's line: the eye, the words, "yours", a new one's dot. -->
					{#snippet secretWords(s: Secret)}
						<span class="secret-row">
							<span class="card-line-glyph" aria-hidden="true">
								<svg
									viewBox="0 0 24 24"
									width="16"
									height="16"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
								>
									<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
								</svg>
							</span>
							<span class="secret-text">{s.text}</span>
							{#if s.author_id === viewerPlayerId}<span class="status-word">yours</span>{/if}
							{#if lines.secrets.has(s.id)}
								<!-- At the end of the line, on its first line. -->
								<span class="line-new"><NewDot label="newly yours to read" /></span>
							{/if}
						</span>
					{/snippet}

					<!-- SECRETS (not on a destroyed asset: its secrets are lost with it, and
					     the old tombstone never opened them either; the eyes in the shut row
					     still say how many it held): each you can read with the eye, how many are hidden from
					     you with the struck eye, and (your own) a line that writes one. -->
					{#snippet secretsSection()}
						<!-- An open revision outlives a break that destroys the asset, so its words stay,
						     and either editor outlives the game's end. -->
						{#if revisedHere || writingHere || (!dead && (canEdit || known.length > 0 || hiddenSecrets > 0))}
							<h3 class="sub-heading secrets-heading">Secrets</h3>
							<ul class="card-lines">
								{#each known as s (s.id)}
									{#if revisingSecretID === s.id}
										<li class="card-line editing">
											<div class="editor">
												<textarea
													class="editor-input"
													aria-label="Your secret"
													bind:value={revisedText.value}
													disabled={revisionSaving}
													rows={4}
													maxlength={TEXT_LIMITS.NARRATIVE}
													onkeydown={(e) => {
														if (e.key === 'Escape') {
															e.preventDefault();
															e.stopPropagation();
															cancelRevise();
														} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
															e.preventDefault();
															void saveRevision(s); /* catches its own errors */
														}
													}}
													{@attach fromAction(focusOnMount)}></textarea>
												{#if revisionError}<ErrorText message={revisionError} />{/if}
												<div class="editor-actions">
													<button
														type="button"
														class="action-btn secondary"
														onclick={cancelRevise}
														disabled={revisionSaving}
													>
														Cancel
													</button>
													<button
														type="button"
														class="action-btn primary"
														onclick={() => saveRevision(s)}
														disabled={revisionSaving || !revisedText.value.trim()}
													>
														{revisionSaving ? '…' : 'Save'}
													</button>
												</div>
											</div>
										</li>
									{:else}
										<li class="card-line secret">
											{#if canEdit && s.revisable}
												<!-- Yours and not yet locked: the whole line is the button,
												     with no edit mark, as your notes are. -->
												<button type="button" class="card-line-btn" onclick={() => startRevise(s)}>
													<InControl>{@render secretWords(s)}</InControl>
												</button>
											{:else}
												{@render secretWords(s)}
											{/if}
										</li>
									{/if}
								{/each}
								{#if hiddenSecrets > 0}
									<li class="card-line hidden-secrets">
										<span class="card-line-glyph" aria-hidden="true">
											<svg
												viewBox="0 0 24 24"
												width="16"
												height="16"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
											>
												<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /><line
													x1="3"
													y1="21"
													x2="21"
													y2="3"
												/>
											</svg>
										</span>
										<span>
											{#if known.length > 0}{hiddenSecrets} more, hidden from you
											{:else}{hiddenSecrets} {hiddenSecrets === 1 ? 'secret' : 'secrets'}, hidden from you{/if}
										</span>
									</li>
								{/if}
								{#if writingHere}
									<li class="card-line editing">
										<div class="editor">
											<textarea
												class="editor-input"
												placeholder="What is this asset helping you hide?"
												bind:value={newSecretText.value}
												disabled={secretSaving}
												rows={4}
												maxlength={TEXT_LIMITS.NARRATIVE}
												onkeydown={(e) => {
													if (e.key === 'Escape') {
														e.preventDefault();
														e.stopPropagation();
														cancelSecret();
													} else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
														e.preventDefault();
														void saveSecret(asset); /* catches its own errors */
													}
												}}
												{@attach fromAction(focusOnMount)}></textarea>
											{#if secretError}<ErrorText message={secretError} />{/if}
											<!-- The book's three conditions for a secret, as one sentence: they sit
												     here, not in the placeholder, because a placeholder vanishes as the
												     player types (owner ruling 2026-12-05, DECISIONS "Writing a secret").
												     The second line says who can read it: the owner, then whoever takes or
												     breaks the asset. -->
											<p class="secret-hint">
												Anything your character could know or make true, as long as it fits the story so far and decides
												nothing for another player’s character.
											</p>
											<p class="secret-hint faint">
												Only you can read it. Whoever takes or breaks this asset learns it.{#if revisableUntil}{' '}You
													can revise it until {revisableUntil} begins.{/if}
											</p>
											<div class="editor-actions">
												<button
													type="button"
													class="action-btn secondary"
													onclick={cancelSecret}
													disabled={secretSaving}
												>
													Cancel
												</button>
												<button
													type="button"
													class="action-btn primary"
													onclick={() => saveSecret(asset)}
													disabled={secretSaving || !newSecretText.value.trim()}
												>
													{secretSaving ? '…' : 'Save'}
												</button>
											</div>
										</div>
									</li>
								{:else if canEdit}
									<li class="card-line add">
										<button type="button" class="card-line-btn" onclick={() => startSecret(asset.id)}>
											<span class="card-line-glyph" aria-hidden="true">+</span>
											Write a secret
										</button>
									</li>
								{/if}
							</ul>
						{/if}
					{/snippet}

					<!-- The foot: "✎ Rename" on the left and, on your other peers,
					     "☆ Make main character" on the right; while swapping, the
					     commit and what it will tear. -->
					{#snippet foot()}
						{#if isSwapCard}
							<div class="swap-commit">
								<div class="editor-actions swap-actions">
									<button
										type="button"
										class="action-btn primary"
										onclick={confirmMcSwap}
										disabled={mcSwapSaving || mcSwapNote == null}
									>
										{mcSwapSaving ? '…' : 'Swap main character'}
									</button>
									<button type="button" class="action-btn secondary" onclick={cancelMcSwap} disabled={mcSwapSaving}>
										Cancel
									</button>
								</div>
								<p class="swap-line">
									{#if mcSwapNote}
										{#if mcSwapDestroys}
											Tears “{mcSwapNote.text}” and destroys <i>{asset.name}</i>. This can’t be undone.
										{:else}
											Tears “{mcSwapNote.text}” from <i>{asset.name}</i>. This can’t be undone.
										{/if}
									{:else}
										Pick the note to tear.
									{/if}
								</p>
								{#if mcSwapError}<ErrorText message={mcSwapError} />{/if}
							</div>
						{:else}
							<div class="card-foot">
								<button
									type="button"
									class="card-line-btn"
									onclick={() => startRename(asset)}
									disabled={renaming || mcSwapTo != null}
								>
									<span class="card-line-glyph" aria-hidden="true"><LogMark family="written" /></span>
									Rename
								</button>
								{#if asset.asset_type === 'peer' && !asset.is_main_character && mainCharacterOffered(phase)}
									<button
										type="button"
										class="card-line-btn"
										onclick={() => startMcSwap(asset)}
										disabled={mcSwapSaving || editingBusy || mcSwapTo != null}
									>
										<span class="card-line-glyph accent" aria-hidden="true"><StarMark size={16} outline /></span>
										Make main character
									</button>
								{/if}
							</div>
							{#if mcClosedFor === asset.id && !mainCharacterSwapOpen(rowState)}
								<!-- Outside the window the button is still tappable and states
								     the rule: one line wherever it is shut, not one per
								     circumstance (R13-20; the server refuses the same swap
								     with a 409). -->
								<p class="swap-line" role="status">{MAIN_CHARACTER_SWAP_CLOSED}</p>
							{/if}
							{#if mcErrorFor === asset.id && mcSwapError}
								<ErrorText message={mcSwapError} />
							{/if}
						{/if}
					{/snippet}

					<li class="asset-item" id={`asset-card-${asset.id}`}>
						<AssetCardSelectable
							{asset}
							ownerColor={playerColor(player)}
							showOwner={false}
							atRiskMark={!sealed}
							bind:open={() => openState[asset.id] ?? false, (v) => (openState[asset.id] = v)}
							holdOpen={editedHere || writingSecretFor === asset.id || revisedHere}
							knownSecretCount={known.length}
							viewerID={viewerPlayerId}
							sectioned={!isSwapCard}
							actSlot={false}
							marginaliaSelectable={isSwapCard}
							selectedMarginaliaID={mcSwapPick}
							selectedAssetID={asset.id}
							onMarginaliaToggle={(id) => pickSwapNote(id)}
							onEditNote={canEdit && !isSwapCard ? (m) => startEdit(asset, m) : undefined}
							editingNoteID={editedHere ? editingNoteID : null}
							{noteEditor}
							afterNotes={!isSwapCard && (canAdd || addBlocked || (editedHere && editingNoteID == null))
								? afterNotes
								: undefined}
							lead={renaming || isSwapCard ? lead : undefined}
							secrets={isSwapCard ? undefined : secretsSection}
							foot={isSwapCard || (canEdit && !renaming) ? foot : undefined}
							nameEditor={renaming ? nameEditor : undefined}
							newMarks={cardMarks(newsForAsset(assetNews, asset.id))}
							newNoteIDs={lines.notes}
						/>
					</li>
				{/each}
			</ul>
		{/if}
	{:else}
		<p class="empty-note">Player not found.</p>
	{/if}
</div>

<style>
	.retinue-view {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.retinue-header {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* The title and, on someone else's sheet, their presence beside it. It wraps
	   under the title when there is no room (a long name, "last here 3 days ago")
	   rather than squeezing either. */
	/* The title and its "?": one run, so the row wraps the presence under both. */
	.title-line {
		display: flex;
		align-items: center;
		min-width: 0;
	}
	.title-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: var(--space-3);
		min-width: 0;
	}

	/* The shared sheet title (deep gold, heading size, 44px tall, clear of the
	   close button) with the owner's shape in front. The text is what gives way
	   when a name runs long: display names can run to 40 characters. */
	.retinue-header .sheet-title {
		/* The shape sits 4px from the name it leads (--space-1), as everywhere. */
		gap: var(--space-1);
		min-width: 0;
		/* Beside the presence the title no longer needs the close button's
		   clearance on its own; the row as a whole keeps clear of it. */
		padding-right: 0;
		margin-bottom: 0;
	}
	.title-row {
		padding-right: calc(var(--space-5) * 2);
		margin-bottom: var(--space-2);
	}
	.title-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Who is here: a status dot and the words beside it. The dot is the one
	   circle on the sheet (a circle means "status", never a player). */
	.presence {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		min-width: 0;
	}
	.status {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.dot {
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		border-radius: var(--radius-dot);
		background: var(--color-neutral);
	}
	.dot.online {
		background: var(--color-success);
	}

	/* Reminder reachability, rendered only while the table is waiting on this
	   player (see the `reminder` derivation). Two tiers, because the two cases
	   want different weights: "reminder due in ~6h" is reassurance and stays in
	   plain secondary text, while "reminders off" / "no device" is the one thing
	   on this sheet that asks the reader to go do something outside the app, so
	   it is a warning notice (orange: careful, not lost). */
	.reminder-line {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* Your own warning row (see the template): a tapRow that opens Profile. The
	   words and the warning mark are the warning orange, the mark first; the arrow
	   at the end is RowMark's, so the row reads as pressable. The row keeps the
	   44px floor from tapRow.css. */
	.reminder-words {
		display: flex;
		align-items: center;
		flex: 1;
		min-width: 0;
		gap: var(--space-2);
		color: var(--color-warning);
		font-size: var(--text-small);
	}

	/* The one status line: the leveraged count on the left, "Sets next scene" at
	   the right edge while it is true. Small capitals, no box. */
	.header-status {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		column-gap: var(--space-4);
		row-gap: var(--space-1);
		margin: 0;
	}
	.header-status .sets-next {
		margin-left: auto;
	}

	/* Leveraged: orange, beside the die and its words, from 1. At 0 the line
	   stays in plain secondary text with a grey die (the status-word default). */
	.status-word {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.lev-word {
		color: var(--color-leveraged);
	}

	/* Prose placeholders ("No assets yet."), upright and faint. Named -note, not .empty:
	   a bare state-class name collides with state classes elsewhere (it once
	   slanted the "+" in every empty marginalia slot); keep placeholder-prose classes
	   off single-word names that a state modifier might also want. */
	.empty-note {
		color: var(--color-text-faint);
		font-size: var(--text-small);
		margin: 0;
	}

	/* ── The cards ───────────────────────────────────────────────────────── */

	.asset-grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* ── In-place editors (a note, a new note, a secret, a name) ─────────────── */

	.editor {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.secret-hint {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		margin: 0;
	}
	.secret-hint.faint {
		color: var(--color-text-faint);
	}
	.editor-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	.rename-actions {
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}

	/* An input: the control corner, a neutral border and the raised-twice fill
	   (it stands on a raised card), at the 16px body size iOS needs to not zoom. */
	.editor-input,
	.rename-input {
		font-family: inherit;
		font-size: var(--text-body);
		color: var(--color-text);
		background: var(--color-surface-2);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
	}
	.editor-input {
		width: 100%;
		box-sizing: border-box;
		line-height: 1.4;
		padding: var(--space-2) var(--space-3);
		resize: vertical;
		min-height: 84px;
	}
	.rename-input {
		flex: 1;
		min-width: 0;
		width: 100%;
		box-sizing: border-box;
		min-height: var(--size-tap);
		padding: var(--space-1) var(--space-3);
	}
	.editor-input:focus,
	.rename-input:focus {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* ── Secrets ─────────────────────────────────────────────────────────── */

	.secrets-heading {
		padding-top: var(--space-2);
		margin-top: var(--space-2);
	}
	.card-line.secret,
	.card-line.hidden-secrets {
		color: var(--color-text-faint);
		font-size: var(--text-small);
		align-items: flex-start;
	}
	.card-line.secret .card-line-glyph,
	.card-line.hidden-secrets .card-line-glyph {
		padding-top: var(--space-1);
	}
	.card-line.hidden-secrets .card-line-glyph {
		color: var(--color-text-faint);
	}
	.card-line.secret {
		color: var(--color-text);
		font-size: var(--text-body);
	}
	/* Inside the line, or inside its button: the glyph, the words and what follows keep to the
	   first line, while a one-line secret still sits in the middle of the 44px button. */
	.secret-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		flex: 1;
		min-width: 0;
		/* Buttons balance their lines (app.css). A secret is prose, and must wrap the same
		   whether it is still a button or has locked. */
		text-wrap: wrap;
	}
	.secret-text {
		flex: 1;
		min-width: 0;
	}
	/* A newly learned secret's dot, at the line's end on its first line (as the
	   card's own note lines draw theirs). */
	.line-new {
		display: inline-flex;
		align-items: center;
		align-self: flex-start;
		flex: none;
		height: 1.4em;
	}

	/* ── The swap ────────────────────────────────────────────────────────── */

	.swap-intro,
	.swap-line {
		margin: 0;
		color: var(--color-text);
	}
	.swap-intro {
		padding: var(--space-2) 0;
	}
	.swap-line {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.swap-commit {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding-top: var(--space-3);
		border-top: 1px solid var(--color-border);
	}
	.swap-actions {
		justify-content: flex-start;
	}
</style>
