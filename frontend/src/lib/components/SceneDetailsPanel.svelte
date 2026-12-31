<!--
	SceneDetailsPanel.svelte

	Shown in the Main Event scene panel while a turn-scene is active, to everyone.
	It reads as a sentence of cards (DECISIONS, "Setting a scene: prompts and
	suggestions"), centred:

	    Days later                       the time chip's words, or the typed note
	    AT                               small capitals, the step sub-heading
	    [the place's card]               a custom place has no card: its name
	    WITH
	    [the cards of those present]     the focus player's main character first
	    ALICE SETS THE SCENE
	    "What is happening as the scene opens"

	Each card says who plays it ("Played by …"), or "Not claimed in chat yet" for a
	peer nobody plays, which reads "Nobody is playing them" once somebody has sat
	out and no player without a character still owes an answer. A card whose player
	has pressed "Nothing to add" also says "· nothing to add", on every screen as
	each press happens, until the press ends (DECISIONS, "Who has nothing to add"). A peer is claimed
	by speaking as them in chat, never here. Every card is the shared asset card,
	opening as anywhere so the table can draw on its notes and the secrets each
	player knows.

	An older scene has no situation but may have the prompt it was set with: that
	stands in the situation's place, in the same centred style, so nothing a live
	game showed here goes away.

	Below the situation the screen depends on the viewer (DECISIONS, "Who the scene
	waits on"):
	  - the focus player: "Reply in chat", then the ending, with a summary for the
	    Public Record;
	  - a player with a character in the scene: "Reply in chat" and "Nothing to add";
	  - one without, while a character is free: "Claim a character" and "Sit this
	    one out";
	  - anyone else: the focus player's screen as a copy. MainEventView wraps it in
	    `data-watching` and `copyGuard`; `copy` is how this panel knows to draw
	    controls for a viewer who can't use them.
	A button is filled only while it is the viewer's move.

	Drawn as the redesign's play steps are: no box and no tint, just small
	headings and the scene's own words, with the step gap between groups. The
	step's heading ("Your move", "The scene", "Waiting on otto") is drawn by the
	page above this panel, so none is drawn here. The only boxes are the game
	pieces (the cards) and the buttons.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/plans/planPanel.css';
	import {
		endScene,
		type Asset,
		type Player,
		type Scene,
		type ScenePeerView,
		type TimeElapsed,
	} from '#lib/api/index.js';
	import { answerScene, type SceneAnswer } from '#lib/api/scenes.js';
	import type { SceneTurn } from '#lib/api/tables.js';
	import { createScenePresser } from '#lib/sceneAnswer.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { whileYouWaitHeading } from '#lib/table/stepHeading.js';
	import '#lib/components/shared/doneButton.css';
	import { playerColor } from '#lib/players/playerColor.js';
	import { useSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AssetCardSelectable from './AssetCardSelectable.svelte';
	import CharCounter from './CharCounter.svelte';
	import QuotedText from '#lib/components/plans/shared/QuotedText.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { useSavedText } from '#lib/savedText.svelte.js';

	interface Props {
		gameID: string | number;
		scene: Scene;
		peers: ScenePeerView[];
		assets: Asset[];
		players: Player[];
		currentPlayerID: number | null;
		isFocusPlayer: boolean;
		/** A watcher's copy of the focus player's screen: the ending field and End Scene
		 *  are drawn, empty and disabled, and do nothing. */
		copy?: boolean;
		/** Where the scene stands, or null while something else holds the row (a roll). */
		turn?: SceneTurn | null;
		/** The players the game waits on. */
		actingIDs?: number[];
		onOpenChat?: (claim: boolean) => void;
		/** Called once End Scene resolves so the parent can refetch state. */
		onSceneEnded: () => void;
	}

	const {
		gameID,
		scene,
		peers,
		assets,
		players,
		currentPlayerID,
		isFocusPlayer,
		copy = false,
		turn = null,
		actingIDs = [],
		onOpenChat = () => {},
		onSceneEnded,
	}: Props = $props();

	// Per-viewer known-secret counts (undefined outside a provider → no eyes).
	const secretCounts = useSecretCounts();

	// The chip's words as the scene sentence opens with them: "Simultaneous" reads
	// "Meanwhile" here (the setup chip keeps its name, since it names the choice).
	const timeLabels: Record<TimeElapsed, string> = {
		moments: 'Moments later',
		hours: 'Hours later',
		days: 'Days later',
		weeks: 'Weeks later',
		flashback: 'Flashback',
		simultaneous: 'Meanwhile',
	};

	function assetByID(id: number): Asset | undefined {
		return assets.find((a) => a.id === id);
	}
	function playerByID(id: number | null | undefined): Player | undefined {
		if (id == null) return undefined;
		return players.find((p) => p.id === id);
	}
	function colorFor(ownerID: number): string {
		return playerColor(playerByID(ownerID));
	}

	const locationAsset = $derived(scene.location_holding_id != null ? assetByID(scene.location_holding_id) : undefined);

	const focusPlayer = $derived(playerByID(scene.focus_player_id));

	// The focus player's main character is implicitly present and never recorded
	// as a scene_peer; surface it at the top of the Present list so it's visible
	// alongside the claimable peers. Always played by the focus player.
	const focusMainCharacter = $derived(
		assets.find(
			(a) => a.asset_type === 'peer' && !a.is_destroyed && a.is_main_character && a.owner_id === scene.focus_player_id,
		) ?? null,
	);
	// "Played by <name>" is a snippet, not a string, so the name is drawn by <PlayerName>.
	// "you" stays a plain word.
	// The free card's words change once everyone who could play them has sat out (DECISIONS, "Who
	// the scene waits on"; the server says when).
	const unclaimedNote = $derived(turn?.nobody_playing ? 'Nobody is playing them' : 'Not claimed in chat yet');

	// The time as the sentence opens with it: a chip's words, or the typed note as
	// written. A plan-scene has neither, but this panel only draws turn-scenes.
	const timeText = $derived(scene.time_elapsed ? timeLabels[scene.time_elapsed] : (scene.time_note ?? ''));

	// Older scenes carry no situation, and show no setter line; one that has the prompt
	// it was set with shows that in the situation's place.
	const situation = $derived((scene.situation ?? '').trim());
	const oldPrompt = $derived((scene.prompt ?? '').trim());

	// ── What the viewer is to the scene ──
	const ownersScreen = $derived(isFocusPlayer || copy);
	// On a copy the buttons are filled as they are on the focus player's own screen.
	const screenPlayer = $derived(copy ? scene.focus_player_id : currentPlayerID);
	const myMove = $derived(screenPlayer != null && actingIDs.includes(screenPlayer));
	const me = $derived(copy ? null : currentPlayerID);
	const inCast = $derived(me != null && !!turn?.cast.includes(me));
	const mayClaim = $derived(me != null && !isFocusPlayer && !!turn?.character_free && !inCast);

	// Filled: End Scene once everyone else is finished, else the reply.
	const endIsNext = $derived(myMove && !!turn?.everyone_done);

	// "· nothing to add" on each card its player plays, from each press as it happens
	// (DECISIONS, "Who has nothing to add"). The server never lists the scene's owner, and a
	// null `turn` (something else holds the row) draws none.
	function nothingToAdd(id: number | null): boolean {
		return id != null && !!turn?.nothing_to_add.includes(id);
	}

	const myAnswer = $derived<SceneAnswer>(inCast ? 'nothing_to_add' : 'sit_out');
	const pressed = $derived(me != null && !!(inCast ? turn?.nothing_to_add : turn?.sitting_out)?.includes(me));
	let answering = $state(false);
	let answerError = $state('');
	const press = createScenePresser(
		(answer, on) => answerScene(gameID, scene.id, answer, on),
		(busy) => (answering = busy),
	);
	async function onAnswer() {
		answerError = '';
		try {
			await press(myAnswer, pressed);
		} catch (e) {
			answerError = e instanceof Error ? e.message : 'Could not save your answer.';
		}
	}

	// ── Ending: a line for the Public Record (the book's step 4 of each row) ──
	const recordLine = useSavedText(() => (copy || !isFocusPlayer ? null : `row:${scene.row_number}:record`));
	const hasLine = $derived(recordLine.value.trim() !== '');
	let lineField = $state<HTMLTextAreaElement | null>(null);
	let endingScene = $state(false);
	let endError = $state('');

	// A one-line-high box that wraps: it grows with what is typed (at most 75
	// characters, so one or two lines) and never shows a scrollbar.
	$effect(() => {
		void recordLine.value;
		if (!lineField) return;
		// border-box: scrollHeight leaves out the borders, so they are added back
		// (offsetHeight − clientHeight) or the last line is clipped by their width.
		lineField.style.height = 'auto';
		lineField.style.height = `${lineField.scrollHeight + lineField.offsetHeight - lineField.clientHeight}px`;
	});

	async function onEndScene() {
		if (endingScene || copy || !isFocusPlayer || !hasLine) return;
		endingScene = true;
		endError = '';
		try {
			const sent = recordLine.sending();
			await endScene(gameID, recordLine.value.trim());
			sent();
			onSceneEnded();
		} catch (e) {
			endError = e instanceof Error ? e.message : 'Could not end scene.';
		} finally {
			endingScene = false;
		}
	}
</script>

<!-- "Played by …": "you" is a plain word on your own screen (never in a copy: design principle 10),
     a player the roster can find is a <PlayerName>, and when
     there is none to find the old words stand in (`fallback`), as they did when this was a string. -->
{#snippet playedBy(id: number | null, fallback: string)}
	<!-- A block, so the note wraps as text; the button would balance its lines and split a long name
	     (DECISIONS, "Who has nothing to add"). "· nothing to add" is nowrap: it moves whole. -->
	<span class="played-note">
		Played by {#if !copy && id === currentPlayerID}you{:else if players.some((p) => p.id === id)}<PlayerName
				{players}
				{id}
			/>{:else}{fallback}{/if}{#if nothingToAdd(id)}{' '}<span class="nothing">· nothing to add</span>{/if}
	</span>
{/snippet}

<section class="scene-details">
	<div class="sentence">
		{#if timeText}<p class="when">{timeText}</p>{/if}

		<h3 class="choices-header joiner">At</h3>
		{#if locationAsset}
			<AssetCardSelectable
				asset={locationAsset}
				ownerColor={colorFor(locationAsset.owner_id)}
				knownSecretCount={secretCounts?.known(locationAsset.id)}
				viewerID={currentPlayerID}
			/>
		{:else}
			<!-- A typed place has no card: its name stands where the card would, in the
			     same centred style. -->
			<p class="custom-place">{scene.location_custom || 'Unknown'}</p>
		{/if}

		<h3 class="choices-header joiner">With</h3>
		<div class="peer-list">
			{#if focusMainCharacter}
				{#snippet focusNote()}{@render playedBy(scene.focus_player_id, 'the focus player')}{/snippet}
				<AssetCardSelectable
					asset={focusMainCharacter}
					ownerColor={colorFor(focusMainCharacter.owner_id)}
					ownerNote={focusNote}
					knownSecretCount={secretCounts?.known(focusMainCharacter.id)}
					viewerID={currentPlayerID}
				/>
			{/if}
			{#each peers as p (p.peer_asset_id)}
				{const asset = $derived(assetByID(p.peer_asset_id))}
				{#if asset && !asset.is_destroyed && asset.id !== focusMainCharacter?.id}
					{#snippet controllerNote()}{@render playedBy(p.controller_player_id, 'someone')}{/snippet}
					<!-- A peer wears its OWNING retinue's colour regardless of who currently
					     controls it in the scene (owner ruling, 2026-07-19); the label still
					     names the controller. -->
					<AssetCardSelectable
						{asset}
						ownerColor={colorFor(asset.owner_id)}
						ownerLabel={p.controller_player_id == null ? unclaimedNote : undefined}
						ownerNote={p.controller_player_id == null ? undefined : controllerNote}
						knownSecretCount={secretCounts?.known(asset.id)}
						viewerID={currentPlayerID}
					/>
				{/if}
			{/each}
		</div>
	</div>

	{#if situation}
		<!-- What is happening as the scene opens: the focus player's words (DECISIONS,
		     "Setting a scene"), centred like the step's other player-written text. -->
		<QuotedText text={situation}>
			{#snippet label()}<PlayerName player={focusPlayer ?? null} name={focusPlayer?.display_name ?? 'Unknown'} /> sets the
				scene{/snippet}
		</QuotedText>
	{:else if oldPrompt}
		<QuotedText text={oldPrompt}>
			{#snippet label()}The prompt{/snippet}
		</QuotedText>
	{/if}

	{#if ownersScreen}
		{#if turn}
			<button
				type="button"
				class="action-btn reply-own"
				class:primary={myMove && !endIsNext}
				class:secondary={!(myMove && !endIsNext)}
				onclick={() => onOpenChat(false)}
			>
				Reply in chat
			</button>
		{/if}
		<!-- Ending is a part of its own, not a sub-step of the scene, headed like a step
		     (DECISIONS, "Who the scene waits on"). The line is required (the book's step 4);
		     End Scene stays greyed out until there is one, and nobody's press holds it. -->
		<div class="ending">
			<StepHeading
				heading={{ ...whileYouWaitHeading('end the scene'), whenSatisfied: copy ? (focusPlayer ?? 'someone') : 'you' }}
			/>
			<div class="group">
				<label class="note" for="scene-summary">A summary for the Public Record</label>
				<textarea
					id="scene-summary"
					rows={1}
					bind:this={lineField}
					placeholder="What happened, in a line?"
					bind:value={recordLine.value}
					disabled={copy}
					maxlength={TEXT_LIMITS.RECORD_LINE}
					class:selected={hasLine}></textarea>
				<CharCounter value={recordLine.value} max={TEXT_LIMITS.RECORD_LINE} warnWithin={20} />
			</div>
			<div class="end-bar">
				<button
					type="button"
					class="action-btn end-btn"
					class:primary={endIsNext}
					class:secondary={!endIsNext}
					onclick={onEndScene}
					disabled={copy || endingScene || !hasLine}
				>
					{endingScene ? '…' : 'End Scene'}
				</button>
				{#if endError}<ErrorText message={endError} extra="inline" />{/if}
			</div>
		</div>
	{:else if inCast || mayClaim}
		<div class="moves">
			<div class="move-row">
				<button
					type="button"
					class="action-btn reply"
					class:primary={myMove}
					class:secondary={!myMove}
					onclick={() => onOpenChat(mayClaim)}
				>
					{mayClaim ? 'Claim a character' : 'Reply in chat'}
				</button>
				<button
					type="button"
					class="action-btn secondary done-btn answer"
					class:active={pressed}
					aria-pressed={pressed}
					onclick={onAnswer}
					disabled={answering}
				>
					{mayClaim ? 'Sit this one out' : 'Nothing to add'}{pressed ? ' ✓ (tap to undo)' : ''}
				</button>
			</div>
			{#if inCast}
				<p class="note">
					<PlayerName player={focusPlayer ?? null} name={focusPlayer?.display_name ?? 'Unknown'} /> decides when the scene
					ends.
				</p>
			{/if}
			{#if answerError}<ErrorText message={answerError} extra="inline" />{/if}
		</div>
	{/if}
</section>

<style>
	/* A run of groups with the step gap between them: no frame, no tint. The
	   page's scene panel is the scroller, so this doesn't scroll on its own; the
	   bottom space keeps the last control off the tab bar. */
	.scene-details {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding-bottom: var(--space-4);
		flex-shrink: 0;
	}

	/* The ending: its own part. Above it, the 16px step gap plus --space-2 makes the 24px
	   planPanel.css's .step-groups puts between larger parts. */
	.ending {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-top: var(--space-2);
		min-width: 0;
	}

	/* The reply and the answer share a line, neither label wrapping; once pressed, the
	   longer green label takes a line of its own. */
	.moves {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-width: 0;
	}
	.move-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.move-row .action-btn {
		white-space: nowrap;
	}
	.reply {
		flex: 1 0 auto;
	}
	.answer {
		flex: 0 0 auto;
	}
	.answer.active {
		flex-basis: 100%;
	}

	/* A plain line under a control or a heading. */
	.note {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* The note under a card's name (the shared card's owner line). Set as a block with the
	   browser's own wrapping, so a long name is not split by the button's text-wrap: balance. */
	.played-note {
		display: block;
		text-wrap: wrap;
	}
	/* "· nothing to add" stays whole on its line. */
	.nothing {
		white-space: nowrap;
	}

	/* A group: a small heading, then what it holds, a closer gap apart. */
	.group {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	/* The small headings (At, With) are the step sub-heading,
	   planPanel.css's .choices-header: 12px deep-gold capitals. It isn't restyled
	   here, so a scene can't drift from a plan. */

	/* The sentence: time, AT, the place, WITH, those present, centred as a set
	   piece is (the game staging a moment), with the cards at full width. */
	.sentence {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-2);
		min-width: 0;
	}
	.joiner {
		text-align: center;
		margin-top: var(--space-2);
	}

	/* "Days later": deep gold italic at the step heading's size (--text-heading, 18px:
	   the owner's ruling, 2026-12-07; the scale gains no step for it). */
	.when {
		margin: 0;
		text-align: center;
		font-size: var(--text-heading);
		font-style: italic;
		color: var(--color-text-gold);
		overflow-wrap: anywhere;
	}

	/* A typed place stands where a card would, in the heading's size and deep gold. Plain: italics
	   mean an asset, and this is not one. */
	.custom-place {
		margin: 0;
		text-align: center;
		font-size: var(--text-heading);
		color: var(--color-text-gold);
		overflow-wrap: anywhere;
	}

	/* The cards, a closer gap apart than the groups are. */
	.peer-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* The record line: a text field standing on the page, one line tall until it
	   wraps, 16px type so iOS doesn't zoom. */
	textarea {
		box-sizing: border-box;
		width: 100%;
		min-height: var(--size-tap);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-body);
		line-height: 1.5;
		resize: none;
		overflow: hidden;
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

	/* A column, so End Scene is centred and a refusal reads under it, not beside it. */
	.end-bar {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
</style>
