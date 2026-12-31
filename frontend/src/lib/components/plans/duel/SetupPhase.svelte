<!-- Duel/SetupPhase.svelte
  Setup phase: who duels (a peer; the player's main character by default) +
  the secret stake-count reveal.

  "Champions" in the rules just means which peer fights — the duellist's main
  character unless they send someone else in their stead. It's narrative only
  and gates nothing; the phase advances on the stake-count reveal alone.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import '#lib/components/shared/actionButton.css';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { electChampion, selectStakes, type Asset, type DuelStake, type Plan, type Player } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import { duelerOf, mainCharacterOf, type DuelRes } from './shared';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import RankChip from '#lib/components/shared/RankChip.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import { untrack } from 'svelte';
	import { afterFailedMove, waitAWhile } from '#lib/plans/stepError.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	let {
		plan,
		duelRes,
		players,
		assets,
		currentPlayerID,
		amParticipant,
		amPreparer,
		amTarget,
		myEsteemRank,
		myStakes,
		onPlansChanged,
		onRefresh,
	}: {
		plan: Plan;
		duelRes: DuelRes;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		amParticipant: boolean;
		amPreparer: boolean;
		amTarget: boolean;
		/** The duellist's esteem rank, or null until it has loaded. The stake cap is
		 *  1 + their esteem status (6 − rank), and no cap is shown without it. */
		myEsteemRank: number | null;
		myStakes: DuelStake[];
		onPlansChanged: () => void;
		onRefresh: () => Promise<void> | void;
	} = $props();

	// ── Who duels (a peer) ───────────────────────────────────────────────────
	const myPeers = $derived(
		currentPlayerID == null
			? []
			: assets.filter((a) => a.owner_id === currentPlayerID && a.asset_type === 'peer' && !a.is_destroyed),
	);
	// A player's main character is their default duellist.
	const myMC = $derived(mainCharacterOf(assets, currentPlayerID));
	const myChampionID = $derived(amPreparer ? duelRes.prepChampID : amTarget ? duelRes.targChampID : null);
	// The peer currently set to duel for me: an elected champion, else my MC.
	const myDuelerID = $derived(myChampionID ?? myMC?.id ?? null);

	// Whoever duels for a side: the elected champion, else their main character. It
	// is an asset, so its name is marked as one (<AssetName>, the one piece every panel uses).
	// Only a player with no peer at all falls back to their own name.

	// Peers I could send in my stead: any but the one already duelling for me. With
	// none the choice can't be made, and the panel says so instead of dropping the
	// button: a player should learn what is possible, not wonder where it went.
	const otherPeers = $derived(myPeers.filter((a) => a.id !== myDuelerID));
	// Nobody to duel for me at all: only a main character lost mid-resolution gets
	// here. The duellist is always a peer, so this never reads as the player fighting.
	const iHaveNoDueler = $derived(duelerOf(assets, currentPlayerID, myChampionID) == null);

	// The duellist reads "you" here; a watcher's copy names them (design principle 10).
	const readerID = useReader();
	const asYou = $derived(currentPlayerID != null && readerID() === currentPlayerID);

	// Duel-type framing carries the narrative weight (arms vs wits).
	const verb = $derived(duelRes.duelType === 'wits' ? 'speaks' : duelRes.duelType === 'arms' ? 'fights' : 'duels');

	// The picker holds a *local* selection while open; nothing is persisted (and
	// no log fires) until the duellist confirms. This avoids spamming the chat
	// with a message on every card tap.
	let changing = $state(false);
	let pendingDuelerID = $state<number | null>(null);
	let championBusy = $state(false);
	// Both belong to the duellist the picker was opened over: once that changes, here or in another tab,
	// the picker closes and its line goes (#lib/plans/stepLine).
	const championLine = new StepLine(() => `${plan.id}:${myChampionID}`);
	$effect(() => {
		void myChampionID;
		untrack(() => (changing = false));
	});
	function openPicker() {
		pendingDuelerID = myDuelerID;
		changing = true;
	}
	async function confirmDueler() {
		if (championBusy) return;
		// Selecting the main character (or clearing) returns to the default —
		// stored as a nil champion.
		const target = pendingDuelerID == null || pendingDuelerID === myMC?.id ? null : pendingDuelerID;
		championBusy = true;
		championLine.text = '';
		try {
			await electChampion(plan.id, target);
			changing = false;
			onPlansChanged();
		} catch (e) {
			championLine.text = e instanceof Error ? e.message : 'Could not set your duellist.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			championBusy = false;
		}
	}

	// ── Stakes ─────────────────────────────────────────────────────────────────
	// Any non-destroyed asset I own may be staked (peer, resource, artifact),
	// leveraged or not. Count is whatever I select: 1..1+esteem status, capped by
	// how many I actually own.
	const myStakeableAssets = $derived(
		currentPlayerID == null ? [] : assets.filter((a) => a.owner_id === currentPlayerID && !a.is_destroyed),
	);
	// The server's cap (game.MaxStakes): 1 + esteem status, where status is 6 − rank.
	const myMaxStakes = $derived(myEsteemRank == null ? null : 1 + Math.max(6 - myEsteemRank, 0));
	// Null while the rank is unknown: nothing is capped, shown or picked until it is.
	const effectiveMaxStakes = $derived(myMaxStakes == null ? 0 : Math.min(myMaxStakes, myStakeableAssets.length));
	function stakeableLabel(a: Asset): string | undefined {
		return a.is_leveraged ? 'already leveraged' : undefined;
	}

	// I've committed once my stakes exist (the server hides the opponent's stakes
	// during setup, so myStakes holds only my own here).
	const iCommitted = $derived(myStakes.length > 0);

	let stakeSelectionIDs = $state<number[]>([]);
	let stakeBusy = $state(false);
	let stakeError = $state('');
	const stakeCountValid = $derived(stakeSelectionIDs.length >= 1 && stakeSelectionIDs.length <= effectiveMaxStakes);
	async function commitStakes() {
		if (stakeBusy || !stakeCountValid) return;
		stakeBusy = true;
		stakeError = '';
		try {
			await selectStakes(plan.id, stakeSelectionIDs);
			stakeSelectionIDs = [];
			onPlansChanged();
			await onRefresh();
		} catch (e) {
			stakeError = e instanceof Error ? e.message : 'Could not commit your stakes.';
			// My stakes come with the duel's own read, not the table's.
			await afterFailedMove(e, onPlansChanged);
			await waitAWhile(onRefresh());
		} finally {
			stakeBusy = false;
		}
	}

	/** Whether the panel leaves its read's line `words` unsaid: a button here is saying them, or a move is out
	 *  and its answer will say what is wrong (a failed stake reads the duel again, and either failure does once a
	 *  table load gets through). One lost connection, one line. */
	export function speaksFor(words: string): boolean {
		if (championBusy || stakeBusy) return true;
		// Only a line that is drawn: the pick's closes with its picker, the stake's goes once the stake is in.
		return (changing && championLine.text === words) || (!iCommitted && stakeError === words);
	}
</script>

{#snippet duelerName(playerID: number | null, champID: number | null)}
	{const who = $derived(duelerOf(assets, playerID, champID))}
	{#if who}<AssetName name={who.name} id={who.id} />{:else}<PlayerName {players} id={playerID} />{/if}
{/snippet}

<div class="step-groups">
	<!-- Who duels. The pairing (who faces whom) is the panel's set piece above, so this
	     group is only the duellist's own choice, and a bystander has none. -->
	{#if amParticipant}
		<div class="choices-section">
			<p class="choices-header">Who {verb} for <PlayerName {players} id={currentPlayerID} reader /></p>
			{#if changing}
				<CardPicker
					label="Choose a peer to duel in your stead"
					items={myPeers}
					{players}
					selected={pendingDuelerID}
					onSelect={(id) => (pendingDuelerID = id)}
				/>
				{#if championLine.text}<ErrorText message={championLine.text} variant="panel" />{/if}
				<div class="step-actions">
					<button class="action-btn primary" onclick={confirmDueler} disabled={championBusy}>
						{championBusy ? '…' : 'Confirm'}
					</button>
					<button type="button" class="action-btn secondary" onclick={() => (changing = false)}> Cancel </button>
				</div>
			{:else if iHaveNoDueler}
				<p class="choices-note">
					{#if asYou}You have{:else}<PlayerName {players} id={currentPlayerID} /> has{/if} no peer to put forward in this
					duel.
				</p>
			{:else}
				<p class="choices-note">
					{@render duelerName(currentPlayerID, myChampionID)}
					{verb} for {#if myChampionID === null}themselves{:else}<PlayerName
							{players}
							id={currentPlayerID}
							reader
						/>{/if}.
				</p>
				{#if otherPeers.length > 0}
					<button type="button" class="action-btn secondary not-a-move" onclick={openPicker}>
						Send someone else
					</button>
				{:else}
					<p class="choices-note muted">
						{#if asYou}You have no other peer to send in your stead.{:else}<PlayerName {players} id={currentPlayerID} />
							has no other peer to send in their stead.{/if}
					</p>
				{/if}
			{/if}
		</div>
	{/if}

	<!-- Stakes -->
	<div class="choices-section">
		<p class="choices-header">The stakes</p>
		<p class="choices-note">
			Each staked asset hides a rolled die for the duel and final difficulty result. More dice means more control, but
			the staked assets could be taken if you lose. All staked assets are leveraged when the duel ends.
		</p>
		{#if amParticipant}
			{#if iCommitted}
				<p class="choices-note">
					You've staked {myStakes.length} asset{myStakes.length === 1 ? '' : 's'}.
				</p>
			{:else if myEsteemRank == null || myMaxStakes == null}
				<!-- The rank has not loaded: the stake line and the picker wait for it, so no cap
				     the server would refuse is ever drawn. -->
			{:else if effectiveMaxStakes < 1}
				<Notice tone="warning">
					{#if asYou}You have no assets available to stake, so you cannot answer this duel.{:else}<PlayerName
							{players}
							id={currentPlayerID}
						/> has no assets available to stake, and cannot answer this duel.{/if}
				</Notice>
			{:else}
				<!-- The stake line is about the duellist's rank (round 20, 2026-12-02: the chip is the one
				     way to show a rank; the cap is the esteem rule in game.MaxStakes), so a watcher's copy
				     names them (design principle 10). The name sits in a span: the line is a flex row, which
				     would otherwise set the "'s" apart from it. -->
				<p class="stake-line">
					<span><PlayerName {players} id={currentPlayerID} reader possessive start /></span>
					<RankChip {players} playerID={currentPlayerID} category="esteem" rank={myEsteemRank} />
					lets {asYou ? 'you' : 'them'} stake up to {myMaxStakes}
					{myMaxStakes === 1 ? 'asset' : 'assets'}.
				</p>
				<CardPicker
					label="Pick 1–{effectiveMaxStakes} of your assets{effectiveMaxStakes < myMaxStakes ? ' (all you own)' : ''}"
					items={myStakeableAssets}
					{players}
					ownerLabel={stakeableLabel}
					multi
					max={effectiveMaxStakes}
					selectedMulti={stakeSelectionIDs}
					onSelectMulti={(ids) => (stakeSelectionIDs = ids)}
				/>
				{#if stakeError}<ErrorText message={stakeError} variant="panel" />{/if}
				<button class="action-btn primary" onclick={commitStakes} disabled={stakeBusy || !stakeCountValid}>
					{stakeBusy ? '…' : `Commit ${stakeSelectionIDs.length} stake${stakeSelectionIDs.length === 1 ? '' : 's'}`}
				</button>
				<EndsNote text="The bouts begin as soon as both duellists have committed their stakes." />
			{/if}
		{:else}
			<p class="choices-note muted">The duellists are choosing their stakes.</p>
		{/if}
	</div>
</div>

<style>
	/* The stake line: a sentence with the rank chip inline. Flex, so the chip keeps its
	   own height and the sentence wraps round it at 375px. */
	.stake-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		margin: 0 0 var(--space-2);
		font-size: var(--text-body);
		line-height: 1.5;
	}
</style>
