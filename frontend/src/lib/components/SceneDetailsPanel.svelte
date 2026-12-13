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
	peer nobody plays: a peer is claimed by speaking as them in chat, never here.
	Every card is the shared asset card, opening as anywhere so the table can draw
	on its notes and the secrets each player knows.

	An older scene has no situation but may have the prompt it was set with: that
	stands in the situation's place, in the same centred style, so nothing a live
	game showed here goes away.

	The focus player also ends the scene here, with a line for the Public Record.
	Everyone else sees that screen as a copy (DECISIONS, "Several players acting":
	one screen for every player): the same pieces in the same words, the field
	empty and the button greyed out. MainEventView wraps it in `data-watching`
	and `copyGuard`; `copy` is how this panel knows to draw the field and button
	for a viewer who can't use them.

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
	import { playerColor } from '#lib/playerColor.js';
	import { useSecretCounts } from '#lib/secretCountsContext.js';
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
	const NOT_CLAIMED = 'Not claimed in chat yet';

	// The time as the sentence opens with it: a chip's words, or the typed note as
	// written. A plan-scene has neither, but this panel only draws turn-scenes.
	const timeText = $derived(scene.time_elapsed ? timeLabels[scene.time_elapsed] : (scene.time_note ?? ''));

	// Older scenes carry no situation, and show no setter line; one that has the prompt
	// it was set with shows that in the situation's place.
	const situation = $derived((scene.situation ?? '').trim());
	const oldPrompt = $derived((scene.prompt ?? '').trim());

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

<!-- "Played by …": "you" is a plain word, a player the roster can find is a <PlayerName>, and when
     there is none to find the old words stand in (`fallback`), as they did when this was a string. -->
{#snippet playedBy(id: number | null, fallback: string)}
	Played by {#if id === currentPlayerID}you{:else if players.some((p) => p.id === id)}<PlayerName
			{players}
			{id}
		/>{:else}{fallback}{/if}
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
				{@const asset = assetByID(p.peer_asset_id)}
				{#if asset && !asset.is_destroyed}
					{#snippet controllerNote()}{@render playedBy(p.controller_player_id, 'someone')}{/snippet}
					<!-- A peer wears its OWNING retinue's colour regardless of who currently
					     controls it in the scene (owner ruling, 2026-07-19); the label still
					     names the controller. -->
					<AssetCardSelectable
						{asset}
						ownerColor={colorFor(asset.owner_id)}
						ownerLabel={p.controller_player_id == null ? NOT_CLAIMED : undefined}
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

	{#if isFocusPlayer || copy}
		<!-- Ending is a section of its own, not a sub-step of the scene: a different act from
		     setting it up (DECISIONS, "Setting a scene"), so its heading is the plan sheet's
		     track heading, centred between two hairlines (planPanel.css `.track-name`, shared
		     as it is), and it is set off by the section gap rather than the sub-step gap.
		     It writes the scene's line on the Public Record, which the chat also folds the
		     finished scene to. Required (the book's step 4); End Scene stays greyed out until
		     there is one. -->
		<div class="ending">
			<span class="track-name">
				<span class="rule"></span>
				<h3 class="choices-header">For the Public Record</h3>
				<span class="rule"></span>
			</span>
			<div class="group">
				<textarea
					rows={1}
					bind:this={lineField}
					aria-label="What happened, in a line?"
					placeholder="What happened, in a line?"
					bind:value={recordLine.value}
					disabled={copy}
					maxlength={TEXT_LIMITS.RECORD_LINE}
					class:selected={hasLine}></textarea>
				<CharCounter value={recordLine.value} max={TEXT_LIMITS.RECORD_LINE} warnWithin={20} />
			</div>
			<!-- The step's one main button. -->
			<div class="end-bar">
				<button
					type="button"
					class="action-btn primary"
					onclick={onEndScene}
					disabled={copy || endingScene || !hasLine}
				>
					{endingScene ? '…' : 'End Scene'}
				</button>
				{#if endError}<ErrorText message={endError} extra="inline" />{/if}
			</div>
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

	/* The ending: its own section. Above it, the 16px step gap plus --space-2 makes the 24px
	   (--space-5) planPanel.css's .step-groups puts between larger parts, so it reads as a
	   part of its own and not as the next sub-step; inside, its heading, the field and the
	   button sit the step's usual 12px apart: the field left-aligned under the centred heading,
	   the button centred, as a step's final button is. */
	.ending {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-top: var(--space-2);
		min-width: 0;
	}

	/* A group: a small heading, then what it holds, a closer gap apart. */
	.group {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	/* The small headings (At, With, For the Public Record) are the step sub-heading,
	   planPanel.css's .choices-header: 12px deep-gold capitals. It isn't restyled
	   here, so a scene can't drift from a plan. The ending's is centred between two
	   hairlines by planPanel.css's .track-name, as the plan sheet's track names are. */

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
