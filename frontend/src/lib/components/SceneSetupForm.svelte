<!--
	SceneSetupForm.svelte

	Rendered in the Main Event scene panel when the focus player needs to set
	a scene (no active scene, no plans pending or resolving on the row).

	The screen, top to bottom: the help row ("How scenes work"), SCENE IDEA, then
	Where, When and Who else, then THE SITUATION and Begin Scene (DECISIONS, "Setting
	a scene: prompts and suggestions"). Three of those ask for a pick:
	- Where: holding cards (single-select) OR a custom location panel.
	- When: a time-elapsed chip OR a free-text note, never both — picking one
	  clears the other. On the Main Event's very first scene (`isFirstScene`)
	  the chips are hidden, since there is no earlier scene for it to be
	  "moments/days later" than; the note is then the only way to answer, and
	  the existing submit gate makes it required without any extra rule.
	- Who else: peer cards (multi-select). Focus player's own main character
	  is implicit and excluded.

	SCENE IDEA only inspires: it is never stored on the scene and never fills a
	box. The server builds the ideas (handler/scene_ideas.go; GET .../scene-ideas):
	Row 1's two fixed ones, a plan's follow prompt, or, on an open row, one idea
	drawn from the table with a reroll button that walks the rest (lib/sceneIdeas.ts).
	An open row with nothing on the table shows no SCENE IDEA at all. Like the rest
	of the step's text it has no box and no tint: the boxes in this form are its
	controls and its cards. Its space only grows: it fits the longest idea shown so
	far, so nothing below it moves when the reroll lands a shorter one.

	THE SITUATION is required, like a place and a time: the book's open scene has
	the focus player describe it before play begins, and nobody can start playing in
	an async game until it is said.

	The step's own heading ("Your move", "Set the scene" or "Waiting on otto", "Set
	the scene") is drawn by the page above this form, so none is drawn here.

	Everything in the draft is plain public text, never anything that could be a
	secret: the idea shown (public table data) and the situation typed (said to the
	whole table when the scene begins).

	Submit posts to /scenes; on success the parent is responsible for
	loading the active scene state (the WS event will also push it).

	A watcher sees a copy of this form (round 16: every player sees one screen).
	It is drawn AS the focus player: `currentPlayerID` is the focus player's, as
	`copyContext` does for a plan's panels, so "whose main character is always
	present" and "whose cards are at risk" follow the screen and not the viewer.
	The selections are mirrored from the focus player's draft. A pick the watcher
	didn't make is THEIRS (the same frame, in grey, never the bright gold that
	means "you"). A typed place or time is a pick too: it wears the selected
	border once it holds text, and the watcher's copy wears the grey one.

	The look and the inertness are not this file's: MainEventView wraps the form
	in `data-watching` (muted as a whole, app.css) and `use:copyGuard` (every control does nothing),
	so no control here is natively disabled for a watcher. What this file keeps
	from the real viewer is `readOnly`: read the draft instead of local state,
	emit no draft, submit nothing.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/plans/planPanel.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import {
		createScene,
		getSceneIdeas,
		type Asset,
		type Player,
		type TimeElapsed,
		type SceneSetupDraft,
	} from '#lib/api/index.js';
	import { createIdeaWalk, type IdeaWalk, type SceneIdea } from '#lib/sceneIdeas.js';
	import { playerColor } from '#lib/players/playerColor.js';
	import { useSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AssetCardSelectable from './AssetCardSelectable.svelte';
	import CharCounter from './CharCounter.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RerollButton from '#lib/components/shared/RerollButton.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import { sendingAll, useSavedText } from '#lib/savedText.svelte.js';

	interface Props {
		gameID: string | number;
		assets: Asset[];
		players: Player[];
		/**
		 * The player this screen is drawn AS: the focus player, on their own screen and
		 * on every watcher's copy of it (lib/plans/copyContext.ts). Never the watcher.
		 */
		currentPlayerID: number | null;
		/** Called once the scene is created. The parent triggers a refetch. */
		onSceneStarted: () => void;
		/**
		 * True when the viewer is not the focus player: this is a copy. The form reads
		 * its selections from `draft` (the focus player's in-flight snapshot, broadcast
		 * over the WS), emits none of its own and submits nothing. It is decided from
		 * the real viewer, as a plan's `ctx.readOnly` is. Whether the controls LOOK and
		 * ACT inert is the wrapper's (copyGuard), not this flag's.
		 */
		readOnly?: boolean;
		/**
		 * Ephemeral mirror of the focus player's selections, broadcast over
		 * the WS. Drives the read-only render; ignored when !readOnly.
		 * Null until the focus player's first change.
		 */
		draft?: SceneSetupDraft | null;
		/**
		 * True on the Main Event's opening scene (row 1), which has no earlier
		 * scene to be "moments/days later" than. Presentation only: it hides
		 * the chips and swaps the note's placeholder. The note then becomes
		 * the only way to satisfy the existing chip-or-note submit gate, so it
		 * is required here without a rule of its own — and the server needs no
		 * matching row check, since "a scene needs an elapsed time or a time
		 * note" already covers it.
		 */
		isFirstScene?: boolean;
		/** The row this scene opens: what is typed is saved for it alone (lib/savedText).
		 *  Left out: memory only. */
		row?: number | null;
	}

	const {
		gameID,
		assets,
		players,
		currentPlayerID,
		onSceneStarted,
		readOnly = false,
		draft = null,
		isFirstScene = false,
		row = null,
	}: Props = $props();

	/** A typed field's saved text. A copy reads the focus player's broadcast, and saves nothing. */
	const typed = (field: string) => useSavedText(() => (readOnly || row == null ? null : `row:${row}:scene:${field}`));

	// ── Where ──────────────────────────────────────────────────────────────────
	const secretCounts = useSecretCounts();

	const holdings = $derived(assets.filter((a) => a.asset_type === 'holding' && !a.is_destroyed));
	let selectedHoldingID = $state<number | null>(null);
	const customLocation = typed('location');

	function selectHolding(asset: Asset) {
		// Toggle off if already selected (single-select with cancel).
		selectedHoldingID = selectedHoldingID === asset.id ? null : asset.id;
		if (selectedHoldingID != null) customLocation.value = '';
	}

	function onCustomInput(value: string) {
		customLocation.value = value;
		if (value.trim() !== '') selectedHoldingID = null;
	}

	// ── When ───────────────────────────────────────────────────────────────────
	const timeOptions: { value: TimeElapsed; label: string }[] = [
		{ value: 'moments', label: 'Moments later' },
		{ value: 'hours', label: 'Hours later' },
		{ value: 'days', label: 'Days later' },
		{ value: 'weeks', label: 'Weeks later' },
		{ value: 'flashback', label: 'Flashback' },
		{ value: 'simultaneous', label: 'Simultaneous' },
	];
	let timeElapsed = $state<TimeElapsed | null>(null);
	const timeNote = typed('time');

	function selectTime(value: TimeElapsed) {
		timeElapsed = timeElapsed === value ? null : value;
		if (timeElapsed != null) timeNote.value = '';
	}
	function onTimeNoteInput(value: string) {
		timeNote.value = value;
		if (value.trim() !== '') timeElapsed = null;
	}

	// ── Who else ──────────────────────────────────────────────────────────────
	// The focus player's own main character is always present. It's pinned at the
	// top of the list, locked checked, and never sent in present_peer_ids (the
	// server treats it as implicitly present and rejects it if listed). The rest
	// are selectable peers.
	const focusMainCharacter = $derived(
		assets.find(
			(a) => a.asset_type === 'peer' && !a.is_destroyed && a.is_main_character && a.owner_id === currentPlayerID,
		) ?? null,
	);
	const presentablePeers = $derived(
		assets.filter(
			(a) => a.asset_type === 'peer' && !a.is_destroyed && !(a.is_main_character && a.owner_id === currentPlayerID),
		),
	);
	let selectedPeerIDs = $state<Set<number>>(new Set());

	function togglePeer(asset: Asset) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy, reassigned to the $state: the update is immutable, so a plain Set already re-renders
		const next = new Set(selectedPeerIDs);
		if (next.has(asset.id)) next.delete(asset.id);
		else next.add(asset.id);
		selectedPeerIDs = next;
	}

	function colorFor(ownerID: number): string {
		return playerColor(players.find((p) => p.id === ownerID));
	}

	// ── Display values ────────────────────────────────────────────────────────
	// Kept from the real viewer (`readOnly`): the focus player alone owns the picks. Focus player renders from local state; read-only viewers render from the
	// draft broadcast by the focus player. Draft fields default to "empty"
	// (null / "") so the form starts blank for late joiners until the first
	// keystroke arrives.
	const displayHoldingID = $derived(readOnly ? (draft?.holding_id ?? null) : selectedHoldingID);
	const displayCustomLocation = $derived(readOnly ? (draft?.custom_location ?? '') : customLocation.value);
	const displayTimeElapsed = $derived<TimeElapsed | null>(
		readOnly ? ((draft?.time_elapsed ?? '') as TimeElapsed) || null : timeElapsed,
	);
	const displayTimeNote = $derived(readOnly ? (draft?.time_note ?? '') : timeNote.value);
	const displayPeerIDs = $derived<Set<number>>(readOnly ? new Set(draft?.present_peer_ids ?? []) : selectedPeerIDs);
	// A typed place or time is the pick itself (typing clears the chips and the
	// holding), so it wears the selected border once it holds text, focused or
	// not. An empty field shows only its focus ring.
	const displayHasLocationText = $derived(displayCustomLocation.trim() !== '');
	const displayHasTimeText = $derived(displayTimeNote.trim() !== '');

	// ── Situation ─────────────────────────────────────────────────────────────
	const situation = typed('situation');
	const displaySituation = $derived(readOnly ? (draft?.situation ?? '') : situation.value);
	const hasSituation = $derived(displaySituation.trim() !== '');

	// ── Scene idea ────────────────────────────────────────────────────────────
	// One idea on show: its paragraphs (Row 1 shows two), the asset name to italicise
	// and the player whose name is drawn in their colour (0 for none).
	interface ShownIdea {
		lines: string[];
		asset: string;
		/** That asset, so its name opens its card; 0 for none. */
		assetID: number;
		playerID: number;
	}
	// The focus player fetches the list once per mount and walks it here. MainEventView mounts one
	// form to each turn; the exception is a reload that wakes straight into a follow scene, which can
	// mount two (lib/plans/turnDraft.ts, sceneTurnKey). A reload of the page starts a fresh walk, and table
	// changes while the form is open are not picked up: an idea naming something just changed only
	// inspires, so it is harmless.
	let ideaMode = $state<'row1' | 'follow' | 'open' | null>(null);
	let ideaList = $state<SceneIdea[]>([]);
	let ideasLoading = $state(untrack(() => !readOnly));
	let walk: IdeaWalk | null = null;
	let current = $state<SceneIdea | null>(null);

	onMount(async () => {
		if (readOnly) return;
		try {
			const res = await getSceneIdeas(gameID);
			ideaMode = res.mode;
			ideaList = res.ideas;
			if (res.mode === 'open') {
				walk = createIdeaWalk(res.ideas);
				current = walk.current();
			}
		} catch {
			// Ideas only inspire: a failed fetch leaves the form without them, never blocks it.
		} finally {
			ideasLoading = false;
		}
	});

	function rerollIdea() {
		// Everything is local: the walk was fetched once, so there is no await to
		// reset around and the old idea stays up until the next replaces it.
		if (walk) current = walk.next();
	}

	/** The focus player's own idea, from the list. */
	const ownIdea = $derived<ShownIdea | null>(
		ideaMode === 'open'
			? current
				? {
						lines: [current.text],
						asset: current.asset_name ?? '',
						assetID: current.asset_id ?? 0,
						playerID: current.player_id ?? 0,
					}
				: null
			: ideaList.length > 0
				? { lines: ideaList.map((i) => i.text), asset: '', assetID: 0, playerID: 0 }
				: null,
	);
	/** What the watcher's copy shows: the focus player's idea, from their draft. */
	const draftIdea = $derived<ShownIdea | null>(
		draft?.idea?.length
			? {
					lines: draft.idea,
					asset: draft.idea_asset ?? '',
					assetID: draft.idea_asset_id ?? 0,
					playerID: draft.idea_player_id ?? 0,
				}
			: null,
	);
	const displayIdea = $derived(readOnly ? draftIdea : ownIdea);

	// The idea's space only grows: every idea shown so far stays in the layout,
	// stacked in one grid cell with only the current one visible, so the cell is
	// as tall as the longest of them and never shrinks back while the form is mounted.
	let shownBefore = $state<ShownIdea[]>([]);
	// JSON, not a join: a newline inside one paragraph must not look like two.
	const shownKey = (i: ShownIdea) => JSON.stringify([i.lines, i.asset, i.assetID, i.playerID]);
	$effect(() => {
		const now = displayIdea;
		if (!now) return;
		untrack(() => {
			if (!shownBefore.some((i) => shownKey(i) === shownKey(now))) shownBefore = [...shownBefore, now];
		});
	});
	const ideaStack = $derived(
		displayIdea && !shownBefore.some((i) => shownKey(i) === shownKey(displayIdea))
			? [...shownBefore, displayIdea]
			: shownBefore,
	);
	// Absent when there is nothing to show; held (empty) only while the focus player's list is on its way.
	const showIdeaGroup = $derived(displayIdea != null || (!readOnly && ideasLoading));
	// Whether the focus player has a reroll to press: only an open row with more than
	// one idea. A copy draws the same button, greyed and inert, when the draft says so.
	const canRerollIdea = $derived(ideaMode === 'open' && ideaList.length > 1);
	const displayCanReroll = $derived(readOnly ? (draft?.idea_reroll ?? false) : canRerollIdea);

	/**
	 * An idea's paragraph cut around the one name the server marked: an asset's (drawn
	 * as one: italic is for assets) or a player's (in their colour; the possessive 's
	 * stays outside, so only the name itself is coloured). A plan idea names its
	 * preparer last ("...for Bob's Make War."), so the player is found from the right.
	 */
	function splitAtName(
		line: string,
		shown: ShownIdea,
	): { before: string; kind: 'asset' | 'player'; name: string; after: string } | null {
		if (shown.asset) {
			const at = line.indexOf(shown.asset);
			if (at >= 0) {
				const after = line.slice(at + shown.asset.length);
				return { before: line.slice(0, at), kind: 'asset', name: shown.asset, after };
			}
		}
		const who = shown.playerID ? players.find((p) => p.id === shown.playerID) : undefined;
		if (who) {
			const at = line.lastIndexOf(`${who.display_name}'s `);
			if (at >= 0) {
				const after = line.slice(at + who.display_name.length);
				return { before: line.slice(0, at), kind: 'player', name: who.display_name, after };
			}
		}
		return null;
	}

	// ── Draft emission ────────────────────────────────────────────────────────
	// While the focus player edits, broadcast a snapshot of their current
	// selections so non-focus clients can mirror the form. Debounced for text
	// fields (which fire on every keystroke); chip/card toggles also pass
	// through the same debounce — 150ms is short enough to feel live.
	let draftTimer: ReturnType<typeof setTimeout> | null = null;
	function flushDraft() {
		if (draftTimer) clearTimeout(draftTimer);
		draftTimer = null;
		const payload: Omit<SceneSetupDraft, 'player_id'> = {
			holding_id: selectedHoldingID,
			custom_location: customLocation.value,
			time_elapsed: timeElapsed ?? '',
			time_note: timeNote.value,
			present_peer_ids: [...selectedPeerIDs],
			idea: ownIdea ? [...ownIdea.lines] : [],
			idea_asset: ownIdea?.asset ?? '',
			idea_asset_id: ownIdea?.assetID ?? 0,
			idea_player_id: ownIdea?.playerID ?? 0,
			idea_reroll: canRerollIdea,
			situation: situation.value,
		};
		window.dispatchEvent(new CustomEvent('uneasy:scene_setup_draft', { detail: payload }));
	}
	$effect(() => {
		// Kept from the real viewer: only the focus player emits a draft, so a copy sends nothing.
		if (readOnly) return;
		// Touch every field so $effect re-runs on any change.
		selectedHoldingID;
		customLocation.value;
		timeElapsed;
		timeNote.value;
		selectedPeerIDs;
		ownIdea;
		canRerollIdea;
		situation.value;
		if (draftTimer) clearTimeout(draftTimer);
		draftTimer = setTimeout(flushDraft, 150);
	});
	// Send the draft on mount too, at once, so a watcher sees the form (and, once
	// it arrives, the first idea) without waiting for the focus player's first change.
	onMount(() => {
		if (!readOnly) flushDraft();
	});
	onDestroy(() => {
		if (draftTimer) {
			clearTimeout(draftTimer);
			draftTimer = null;
		}
	});

	// ── Submit ────────────────────────────────────────────────────────────────
	// A place, a time and a situation. A chip or a note, never both (selectTime / onTimeNoteInput clear each
	// other). With the chips hidden on the opening scene this is what makes
	// the note required there. Read from the DISPLAYED picks, so a copy's button
	// reads as the focus player's own does (for them the two are the same); whether
	// it can DO anything is `submit`'s readOnly guard and copyGuard, never this.
	const hasLocation = $derived(displayHoldingID != null || displayHasLocationText);
	const hasTime = $derived(displayTimeElapsed != null || displayHasTimeText);
	const canSubmit = $derived(hasLocation && hasTime && hasSituation);
	let submitting = $state(false);
	let error = $state('');

	async function submit() {
		// Decided from the real viewer: a copy submits nothing, whatever the picks it shows
		// (the belt over copyGuard).
		if (readOnly || !canSubmit || submitting) return;
		submitting = true;
		error = '';
		try {
			const params: Parameters<typeof createScene>[1] = {
				present_peer_ids: [...selectedPeerIDs],
				situation: situation.value.trim(),
			};
			if (selectedHoldingID != null) {
				params.location_holding_id = selectedHoldingID;
			} else {
				params.location_custom = customLocation.value.trim();
			}
			// Exactly one of the two, matching what the player actually chose.
			// Sending a `?? 'moments'` fallback beside a note is what wrote a
			// duration nobody picked into every note-only scene before 054.
			if (timeElapsed != null) {
				params.time_elapsed = timeElapsed;
			} else {
				params.time_note = timeNote.value.trim();
			}
			const sent = sendingAll(customLocation, timeNote, situation);
			await createScene(gameID, params);
			sent();
			onSceneStarted();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start scene.';
		} finally {
			submitting = false;
		}
	}
</script>

<section class="scene-setup">
	<!-- Setting a scene is the one recurring turn in the game with no rules
	     text anywhere near it: the form asks three questions and says nothing
	     about what makes a good answer to them (ALL_RULES_OVERVIEW.md "Setting
	     Scenes"). What it teaches is the disposition — describe a situation,
	     don't plan an outcome — and then hands the reader somewhere to look
	     when they have no idea at all.

	     Shown to WATCHERS TOO, not just the focus player (owner ruling,
	     2026-08-09). The lede is addressed to the whole table — everyone acts
	     the scene out in chat — and the moment a player can best absorb how
	     scenes work is while someone else sets one, with nothing to fill in
	     and no turn to take. Gating it on the actor would also have made this
	     the one disclosure in the app that hides from a player waiting their
	     turn; neither prologue one does. The "Need ideas?" prompts do read as
	     next-time advice for a watcher, which is the whole cost.

	     A watcher's form is a mirror of the focus player's draft, grey and inert
	     (MainEventView's switch and copyGuard). This disclosure is the one thing
	     on it that only reads, so copyGuard lets it open, as it does for the
	     focus player. -->
	<HelpDisclosure title="How scenes work" id="scene-setup-help-body">
		<p class="help-lede">
			You're choosing the moment the table plays out next. Everyone acts it out in chat with the present characters, in
			either first or third person.
		</p>
		<p class="help-text">
			Describe a situation that interests you without thinking too hard about what its outcome may be; just drop
			characters into an interesting scenario and see what happens.
		</p>
		<h4>Need ideas?</h4>
		<ul class="help-list">
			<li>Are there any green Tones you want to explore?</li>
			<li>Are there any assets or marginalia that interest you?</li>
			<li>How is your character preparing for upcoming plans in the Public Record?</li>
			<li>Ask for help if you have an idea, but are unsure of how to show it.</li>
		</ul>
	</HelpDisclosure>

	<!-- SCENE IDEA: only inspires, never stored. Absent when an open row has nothing to
	     offer. The ideas shown so far sit in one grid cell (only the current one
	     visible) so the cell fits the longest and never shrinks; the reroll is pinned
	     top right, so nothing below it, and never the button under the thumb, moves.
	     A watcher's copy draws the idea the focus player is looking at, from the draft. -->
	{#if showIdeaGroup}
		<div class="group idea-group" aria-busy={ideasLoading}>
			<h3 class="choices-header idea-heading">
				{(displayIdea?.lines.length ?? 0) > 1 ? 'Scene ideas' : 'Scene idea'}
			</h3>
			<div class="idea-stack" class:loading={ideasLoading && !displayIdea}>
				{#each ideaStack as shown (shownKey(shown))}
					{const live = $derived(displayIdea != null && shownKey(shown) === shownKey(displayIdea))}
					<div class="idea" class:ghost={!live} aria-hidden={!live}>
						{#each shown.lines as line, i (i)}
							{const parts = $derived(splitAtName(line, shown))}
							<!-- Row 1's two ideas are alternatives, so an "or" sits between them. Only Row 1
							     shows more than one paragraph; every other row shows exactly one. -->
							{#if i > 0}<p class="idea-or">or</p>{/if}
							<p>
								{#if parts}{parts.before}{#if parts.kind === 'asset'}<AssetName
											name={parts.name}
											id={live ? shown.assetID : null}
										/>{:else}<PlayerName {players} id={shown.playerID} />{/if}{parts.after}{:else}{line}{/if}
							</p>
						{/each}
					</div>
				{/each}
			</div>
			{#if displayCanReroll}
				<div class="idea-reroll">
					<RerollButton label="Another scene idea" onclick={rerollIdea} />
				</div>
			{/if}
		</div>
	{/if}

	<div class="group">
		<h3 class="choices-header">Where</h3>
		{#if holdings.length === 0}
			<p class="hint">No holdings yet — use a custom location below.</p>
		{:else}
			<div class="cards">
				{#each holdings as h (h.id)}
					<AssetCardSelectable
						asset={h}
						ownerColor={colorFor(h.owner_id)}
						viewerID={currentPlayerID}
						knownSecretCount={secretCounts?.known(h.id)}
						selectable
						selected={displayHoldingID === h.id}
						theirs={readOnly}
						onToggle={selectHolding}
					/>
				{/each}
			</div>
		{/if}

		<!-- A typed place and a picked holding are alternatives (picking one
		     clears the other). Whichever is chosen wears the same 2px frame: the
		     picked card by its border and tick, and a typed place by the frame
		     once it holds text. A watcher sees either in the grey look, never gold. -->
		<input
			type="text"
			aria-label="Another location"
			placeholder="Another location"
			value={displayCustomLocation}
			oninput={(e) => onCustomInput((e.target as HTMLInputElement).value)}
			maxlength={TEXT_LIMITS.NAME}
			class:selected={displayHasLocationText && !readOnly}
			class:theirs={displayHasLocationText && readOnly}
		/>
	</div>

	<div class="group">
		<h3 class="choices-header">When</h3>
		<!-- Six chips in a row of several, so the compact size: three to a
		     line on a phone. They are all "later than the last scene", which
		     the opening scene has nothing to be. Only the free-text note is
		     offered there,
		     and its placeholder carries the example instead of a hint line —
		     Where is required with no marker either, so an extra line here
		     would make this the one over-explained field in the form. -->
		{#if !isFirstScene}
			<div class="chips">
				{#each timeOptions as opt (opt.value)}
					<Chip
						compact
						selected={displayTimeElapsed === opt.value}
						theirs={readOnly}
						onclick={() => selectTime(opt.value)}
					>
						{opt.label}
					</Chip>
				{/each}
			</div>
		{/if}
		<input
			type="text"
			aria-label={isFirstScene ? 'When the scene opens' : 'Another time'}
			placeholder={isFirstScene ? 'At night? At the coronation?' : 'Another time'}
			value={displayTimeNote}
			oninput={(e) => onTimeNoteInput((e.target as HTMLInputElement).value)}
			maxlength={TEXT_LIMITS.SCENE_TIME_NOTE}
			class:selected={displayHasTimeText && !readOnly}
			class:theirs={displayHasTimeText && readOnly}
		/>
	</div>

	<div class="group">
		<h3 class="choices-header">Who else is here</h3>
		<div class="cards">
			{#if focusMainCharacter}
				<AssetCardSelectable
					asset={focusMainCharacter}
					ownerColor={colorFor(focusMainCharacter.owner_id)}
					viewerID={currentPlayerID}
					knownSecretCount={secretCounts?.known(focusMainCharacter.id)}
					ownerLabel="Always present"
					selectable
					selected={true}
					theirs={readOnly}
					disabled={true}
				/>
			{/if}
			{#if presentablePeers.length === 0}
				{#if !focusMainCharacter}
					<p class="hint">No other peers in play yet.</p>
				{/if}
			{:else}
				{#each presentablePeers as peer (peer.id)}
					<AssetCardSelectable
						asset={peer}
						ownerColor={colorFor(peer.owner_id)}
						viewerID={currentPlayerID}
						knownSecretCount={secretCounts?.known(peer.id)}
						selectable
						selected={displayPeerIDs.has(peer.id)}
						theirs={readOnly}
						onToggle={togglePeer}
					/>
				{/each}
			{/if}
		</div>
	</div>

	<!-- THE SITUATION: required, said before play begins (the book's step 3). A typed
	     answer is a pick, so it wears the selected frame once it holds text, and a
	     watcher's copy the grey one, as the typed place and time do. -->
	<div class="group">
		<h3 class="choices-header">The situation</h3>
		<RecordField>
			<textarea
				rows={4}
				aria-label="The situation"
				placeholder="What is happening as the scene opens?"
				value={displaySituation}
				oninput={(e) => (situation.value = (e.target as HTMLTextAreaElement).value)}
				maxlength={TEXT_LIMITS.NARRATIVE}
				class:selected={hasSituation && !readOnly}
				class:theirs={hasSituation && readOnly}></textarea>
			<!-- Near the cap the counter is the field's small line: it takes the left of the link's. -->
			{#snippet hint()}
				<CharCounter value={displaySituation} max={TEXT_LIMITS.NARRATIVE} warnWithin={50} />
			{/snippet}
		</RecordField>
	</div>

	{#if error}<ErrorText message={error} />{/if}

	<!-- The step's one main button. Greyed out until the form can be
	     submitted (a place, a time and a situation), which is how Send reads before there
	     is text. A watcher's copy draws it too, always greyed out and inert. -->
	<button type="button" class="action-btn primary" onclick={submit} disabled={!canSubmit || submitting}>
		{submitting ? '…' : 'Begin Scene'}
	</button>
</section>

<style>
	/* The form is a run of groups with the step gap between them: no frame, no
	   tint. The page's scene panel is the scroller, so the form doesn't scroll
	   on its own; the bottom space keeps the last control off the tab bar. */
	.scene-setup {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding-bottom: var(--space-4);
		flex-shrink: 0;
	}

	/* A group: a small heading, then what it asks, a closer gap apart. */
	.group {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	/* The small heading over each group (Scene idea, Where, When, Who else, The situation) is the step
	   sub-heading, planPanel.css's .choices-header: 12px deep-gold capitals. It
	   isn't restyled here, so a scene's groups can't drift from a plan's. */

	/* SCENE IDEA: the heading and the idea on the left, the reroll pinned top right
	   in its own column, so a longer idea wraps beside the button and never under it. */
	.idea-group {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		column-gap: var(--space-2);
		row-gap: var(--space-2);
		align-items: start;
	}
	.idea-heading {
		grid-column: 1;
		grid-row: 1;
	}
	.idea-stack {
		grid-column: 1;
		grid-row: 2;
		display: grid;
		min-width: 0;
	}
	/* Every idea shown so far shares the one cell, so the cell is as tall as the
	   longest and never shrinks; only the live one is visible. */
	.idea {
		grid-area: 1 / 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--color-text);
	}
	.idea p {
		margin: 0;
	}
	/* The "or" between Row 1's two ideas: small, secondary and italic (the owner's call
	   here; asset names are the other italic), centred between ideas that stay left-aligned.
	   The paragraph gap above and below is the .idea column's own gap. */
	.idea .idea-or {
		text-align: center;
		font-size: var(--text-small);
		font-style: italic;
		color: var(--color-text-secondary);
	}
	.idea.ghost {
		visibility: hidden;
	}
	/* Held while the focus player's list is on its way: about three lines, so the
	   form below is placed once and a late arrival doesn't shove it down. */
	.idea-stack.loading {
		min-height: calc(3 * 1.5 * var(--text-body));
	}
	/* The button sits in the idea's row, its vertical centre on the centre of the idea's
	   first line (a line is 1.5 body-heights tall, so its centre is 0.75 down), not level
	   with the heading. That puts its top above the idea by the difference, so it is
	   shifted up with `top` rather than a margin: it moves the paint, not the layout, and
	   spills into the row gap and the empty right of the heading. Pinned top right of the
	   idea, so a longer or shorter idea never moves it. */
	.idea-reroll {
		grid-column: 2;
		grid-row: 2;
		align-self: start;
		position: relative;
		top: calc(0.75 * var(--text-body) - var(--size-tap) / 2);
	}

	/* Help body. HelpDisclosure owns the frame and the gap between these;
	   everything here is the prose itself, one size down from step text since it
	   is reference, and secondary except for the lede. No margins: the body is a
	   flex column with a gap, so a margin here would double the space. */
	.help-lede {
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	.help-text {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	h4 {
		margin: 0;
		font-size: var(--text-small);
		font-weight: 400;
		color: var(--color-text);
	}
	/* The house prose-bullet list (planPanel.css's .resolved-so-far-list): disc
	   markers indented one step, margin and padding zeroed rather than riding
	   the browser's 40px padding. Its type matches the paragraph above it. */
	.help-list {
		margin: 0 0 0 var(--space-4);
		padding: 0;
		list-style: disc;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	/* li + li, not a margin on every li: a leading margin on the first item
	   collapses out through the zero-padding ul and reopens the gap the line
	   above just closed. */
	.help-list li + li {
		margin-top: var(--space-1);
	}

	/* "Nothing to pick here" lines: what the game is saying, so secondary and
	   plain (italic is for asset names). */
	.hint {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	.cards {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* A text field standing on the page: the raised surface and the neutral
	   control border, 16px type so iOS doesn't zoom the page when it takes
	   focus, and 44px tall. */
	input[type='text'] {
		box-sizing: border-box;
		width: 100%;
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-body);
	}
	input[type='text']::placeholder {
		color: var(--color-text-faint);
	}
	input[type='text']:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	/* A typed answer is a pick: the 2px selected frame (bright gold, the second
	   pixel an inset shadow so nothing moves) once the field holds text. A
	   watcher's copy of it is THEIRS, in grey. */
	input[type='text'].selected {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	input[type='text'].theirs {
		border-color: var(--color-theirs);
		box-shadow: inset 0 0 0 1px var(--color-theirs);
		color: var(--color-text);
	}

	/* The situation: a text field standing on the page like the inputs above, four
	   lines tall, 16px type so iOS doesn't zoom. The global dark-theme rule styles
	   inputs, not textareas, so this one is dressed here with the tokens. */
	textarea {
		box-sizing: border-box;
		width: 100%;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-body);
		line-height: 1.5;
		resize: none;
	}
	textarea::placeholder {
		color: var(--color-text-faint);
	}
	textarea:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	textarea.selected {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	textarea.theirs {
		border-color: var(--color-theirs);
		box-shadow: inset 0 0 0 1px var(--color-theirs);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
