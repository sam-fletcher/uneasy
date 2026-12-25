<!-- MainCharacterChoicePanel.svelte
  Takeover panel for RowStateAwaitMainCharacterChoice: one or more players lost
  their main character (it was taken, traded, or destroyed) and must choose a
  replacement before play resumes.

  Every player sees the panel (the whole table is paused). A player in `actingPlayerIDs` has it
  live; everyone else sees the first of them as a copy (round 16: the panel is drawn AS that
  player, `currentPlayerID`, greyed and still by MainEventView), so there is no line of its own for
  a watcher. Only a player who is in `actingPlayerIDs` gets inputs:
    • Has at least one peer  → promote one (free).
    • Has no peers left      → conscript a brand new peer as main character, at
                               the custom-rule cost of all their assets becoming
                               leveraged.

  The panel is its steps under the step heading MainEventView draws, with no box: the play area already
  frames it, and boxes are for things a player presses. The cost of conscripting is a
  warning notice (orange: careful), not a red tinted box, since nothing has
  been lost yet and the player is choosing it.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import type { Asset, Player } from '#lib/api/index.js';
	import { updateAsset, replaceMainCharacter } from '#lib/api/index.js';
	import CardPicker from '#lib/components/plans/CardPicker.svelte';
	import AssetCreationForm from '#lib/components/AssetCreationForm.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import EndsNote from '#lib/components/plans/shared/EndsNote.svelte';
	import { sendingAll, useSavedText } from '#lib/savedText.svelte.js';

	interface Props {
		gameID: number;
		assets: Asset[];
		players: Player[];
		currentPlayerID: number | null;
		/** Players who still owe a replacement choice (server-authoritative). */
		actingPlayerIDs: number[];
		/** A watcher's copy of `currentPlayerID`'s screen: its facts name them (design principle 10).
		 *  This screen has no plan root above it to say so. */
		copy?: boolean;
	}

	let { gameID, assets, players, currentPlayerID, actingPlayerIDs, copy = false }: Props = $props();

	const amActing = $derived(currentPlayerID != null && actingPlayerIDs.includes(currentPlayerID));

	// My remaining peers — the promote pool. (The lost main character is already
	// gone from my retinue: taken assets change owner, destroyed ones are flagged.)
	const myPeers = $derived(
		assets.filter((a) => a.owner_id === currentPlayerID && a.asset_type === 'peer' && !a.is_destroyed),
	);

	let busy = $state(false);
	let err = $state<string | null>(null);

	// ── Promote an existing peer ──────────────────────────────────────────────
	let selectedPeerID = $state<number | null>(null);

	async function promote() {
		if (selectedPeerID == null || busy) return;
		busy = true;
		err = null;
		try {
			// No current main character → a clean flip, no tear required.
			// Anything typed for a conscript is moot once this lands.
			const sent = sendingAll(newName, newMarginalia);
			await updateAsset(selectedPeerID, { is_main_character: true });
			sent();
			// The row-state broadcast clears the gate for everyone.
		} catch (e) {
			err = e instanceof Error ? e.message : 'Could not set main character.';
		} finally {
			busy = false;
		}
	}

	// ── Conscript a new peer (no peers left) ──────────────────────────────────
	const newName = useSavedText(() => `game:newmc:name`);
	const newMarginalia = useSavedText(() => `game:newmc:marginalia`);

	async function conscript() {
		if (busy) return;
		const name = newName.value.trim();
		const marginalia = newMarginalia.value.trim();
		if (name === '' || marginalia === '') {
			err = 'Give your new character a name and one marginalia.';
			return;
		}
		busy = true;
		err = null;
		try {
			const sent = sendingAll(newName, newMarginalia);
			await replaceMainCharacter(gameID, { name, marginalia: [marginalia] });
			sent();
		} catch (e) {
			err = e instanceof Error ? e.message : 'Could not create main character.';
		} finally {
			busy = false;
		}
	}
</script>

<!-- No heading of its own: the open step's heading (StepHeading, "Choose a new main
     character", with who it waits on) is the screen's one heading. -->
<div class="mc-choice">
	{#if amActing}
		<p class="lede">
			{#if copy}<PlayerName {players} id={currentPlayerID} /> has lost their main character: taken, traded away or destroyed.
				Everyone needs one before play goes on, so the table is waiting on <PlayerName
					{players}
					id={currentPlayerID}
				/>. The log says what happened to them.{:else}Your main character is no longer yours: they were taken, traded
				away or destroyed. Everyone needs one before play goes on, so the table is waiting on you. The log says what
				happened to them.{/if}
		</p>

		{#if myPeers.length > 0}
			<CardPicker
				viewerID={currentPlayerID}
				label="Choose a peer from your retinue to become your new main character"
				items={myPeers}
				{players}
				selected={selectedPeerID}
				onSelect={(id) => (selectedPeerID = id)}
			/>
			<div class="actions">
				<button class="action-btn primary" onclick={promote} disabled={busy || selectedPeerID == null}>
					{busy ? '…' : 'Make main character'}
				</button>
			</div>
		{:else}
			<Notice tone="warning">
				{#if copy}<PlayerName {players} id={currentPlayerID} /> has no peers left to promote. You may conscript a brand new
					character — but the upheaval costs <PlayerName {players} id={currentPlayerID} />: all of their assets,
					including this new one, will become leveraged.{:else}You have no peers left to promote. You may conscript a
					brand new character — but the upheaval costs you: all of your assets, including this new one, will become
					leveraged.{/if}
			</Notice>
			<AssetCreationForm
				{gameID}
				assetType="peer"
				bind:name={newName.value}
				bind:marginalia={newMarginalia.value}
				disabled={busy}
			/>
			<div class="actions">
				<button
					class="action-btn primary"
					onclick={conscript}
					disabled={busy || !newName.value.trim() || !newMarginalia.value.trim()}
				>
					{busy ? '…' : 'Conscript new main character'}
				</button>
			</div>
		{/if}

		<EndsNote text="Play goes on once every player who lost a main character has chosen a new one." />
		{#if err}<ErrorText message={err} />{/if}
	{/if}
</div>

<style>
	.mc-choice {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.lede {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.4;
	}
	.actions {
		display: flex;
		justify-content: center;
		gap: var(--space-2);
		margin-top: var(--space-1);
	}
</style>
