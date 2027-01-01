<!-- MakeWar/CostOfBattle.svelte
  The active payer's picker, tied to the same refresh cycle and the `BattleCostForm`
  sub-component, and under it "Still to pay": one line per payer with every opponent they still
  owe, in the order they pay ("The war's screens", owner, 2027-01-01). While an older war pays
  first, a player in this war reads a line saying so where the picker would be. A player joining a war pays through
  WarStatus's join, not here: joining and paying are one action. Whose turn it is to pay is the
  open step's heading, drawn by the page, so it is not repeated here.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { payBattleCost, proposePeace, type Asset, type Player, type WarStateResponse } from '#lib/api/index.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import BattleCostForm, { type BattleSubmission } from './BattleCostForm.svelte';
	import { assetsWithIntactMarginalia, ownerUnleveragedAssets, playerName } from '../shared';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import { useSavedText, useSavedTextOwner } from '#lib/savedText.svelte.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { draftIsOnTheTable, stillToPay } from '#lib/war/warText.js';

	let {
		war,
		planID,
		players,
		assets,
		currentPlayerID,
		amFullParticipant,
		waitsOnSpoils = false,
		settledInPlay = false,
		onChanged,
		rereadWar,
		setError,
	}: {
		war: WarStateResponse;
		planID: number;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		amFullParticipant: boolean;
		/** Spoils are still to be taken, in this war or another, so nobody pays. */
		waitsOnSpoils?: boolean;
		/** In a war's sheet while the play area is settling this war: leave what is
		 *  still to pay and the payer's form there. */
		settledInPlay?: boolean;
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	// A proposal whose answer was lost landed all the same: its saved words would come back in a
	// later row's form, so they go once the war shows them on the table. Compared with whose words are
	// saved, not the player this screen is of: by then the proposer's screen is often a voter's copy.
	const savedTerms = useSavedText(() => `plan:${planID}:peace`);
	const textOwner = useSavedTextOwner();
	$effect(() => {
		if (draftIsOnTheTable(war.open_proposal, textOwner()?.playerID ?? null, savedTerms.value)) savedTerms.clear();
	});

	const activePayerID = $derived(war.outstanding_costs[0]?.payer_id ?? null);
	// Proposing peace is the proposer's cost-of-battle choice for the row, so
	// while terms are on the table the war waits on the VOTE, not on a payment —
	// the server names the voters as the ones it waits on, to match. Without this
	// the pointer kept saying "waiting on <proposer> to pay" and the proposer
	// kept a payment form open beside their own proposal.
	const peaceOnTable = $derived(war.open_proposal != null);
	// The cost of battle is paid one war at a time, the older war first (RULINGS, Make
	// War): while an older war still owes, nobody here is owed a payment, and the server
	// refuses it (mwEarlierWarMsg).
	const waitsOnOlder = $derived(war.waits_on_older_war);
	// Why nobody here pays is said to a player in the war. One outside it reads the reason once, in
	// the line under their Join chips (joinClosedLine). The build's call, not the owner's.
	const inTheWar = $derived(war.participants.some((p) => p.player_id === currentPlayerID));
	const itsMyCostTurn = $derived(
		!waitsOnSpoils && !waitsOnOlder && !peaceOnTable && activePayerID != null && activePayerID === currentPlayerID,
	);
	// A refused or withdrawn proposer can't offer peace in this war again this row (RULINGS, Make War,
	// owner 2027-01-01; the server refuses, mwPeaceBarred).
	const peaceBarred = $derived(currentPlayerID != null && war.peace_barred.includes(currentPlayerID));

	// The payer reads "your"; a watcher's copy of their screen names them (design principle 10).
	const readerID = useReader();
	const costLabel = $derived(
		currentPlayerID != null && readerID() === currentPlayerID
			? 'Your cost of battle'
			: `${playerName(players, currentPlayerID)}'s cost of battle`,
	);
	const myOwedOpponents = $derived(
		war.outstanding_costs.filter((c) => c.payer_id === currentPlayerID).map((c) => c.opponent_id),
	);

	const myMarginaliaAssets = $derived(assetsWithIntactMarginalia(assets, currentPlayerID));
	const myUnleveraged = $derived(ownerUnleveragedAssets(assets, currentPlayerID));
	// Mirrors the server's count (mwLiveAssets): what decides whether the payment is a surrender.
	const myLiveAssetCount = $derived(assets.filter((a) => a.owner_id === currentPlayerID && !a.is_destroyed).length);

	async function handleCostSubmit(s: BattleSubmission) {
		setError('');
		try {
			if (s.kind === 'peace') {
				await proposePeace(planID, s.terms);
			} else if (s.choice === 'break_asset') {
				await payBattleCost(planID, {
					opponent_id: s.opponent_id,
					choice: 'break_asset',
					marginalia_id: s.marginalia_id,
					surrender: s.surrender,
				});
			} else {
				await payBattleCost(planID, {
					opponent_id: s.opponent_id,
					choice: 'leverage_two',
					asset_id_1: s.asset_id_1,
					asset_id_2: s.asset_id_2,
					surrender: s.surrender,
				});
			}
			await onChanged();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Could not pay cost.');
			await afterFailedMove(e, rereadWar);
			throw e;
		}
	}
</script>

<!-- Why there is nothing to do here. With peace terms on the table the vote says the same
     of itself (PeaceFlow). Spoils come before either war's payments, so they are said first, as the
     server refuses them first (RULINGS, Make War). -->
{#if !settledInPlay && war.status === 'active' && war.outstanding_costs.length > 0 && (waitsOnSpoils || waitsOnOlder) && !peaceOnTable && inTheWar}
	<p class="owed-note">
		{waitsOnSpoils
			? 'The spoils of war are taken first. The cost of battle follows once they are.'
			: "The older war pays its cost of battle first. This war's follows once it is settled."}
	</p>
{/if}

{#if !settledInPlay && itsMyCostTurn && amFullParticipant && currentPlayerID != null}
	<!-- The heading above ("Your move", "Pay the cost of battle") is the visible
	     title, so the group is named for a screen reader instead of repeating it. -->
	<div class="choices-section" role="group" aria-label={costLabel}>
		<BattleCostForm
			mode="cost"
			opponents={myOwedOpponents}
			{players}
			payerID={currentPlayerID}
			marginaliaAssets={myMarginaliaAssets}
			unleveraged={myUnleveraged}
			allowPeace
			{peaceBarred}
			allowSurrender
			liveAssetCount={myLiveAssetCount}
			onSubmit={handleCostSubmit}
			saveAs={`${planID}:peace`}
		/>
		<EndsNote text="Play goes on once every battle cost is paid and every surrender's spoils are taken." />
	</div>
{/if}

<!-- Nobody pays while peace terms are on the table, so the list goes then. `.owed-against` marks
     each payment inside a payer's line (the browser specs count them). -->
{#if !settledInPlay && war.status === 'active' && !peaceOnTable && war.outstanding_costs.length > 0}
	<div class="owed">
		<p class="choices-header">Still to pay</p>
		<ul class="owed-list">
			{#each stillToPay(war.outstanding_costs) as line (line.payer_id)}
				<li class="owed-line">
					<span>
						{@render person(line.payer_id)}
						<span class="owed-to">against</span>
						{#each line.opponent_ids as opponent, i (opponent)}{#if i > 0}<span class="owed-to">
									{i === line.opponent_ids.length - 1 ? ' and ' : ', '}
								</span>{/if}<span class="owed-against">{@render person(opponent)}</span>{/each}
					</span>
				</li>
			{/each}
		</ul>
	</div>
{/if}

<!-- A player as the table knows them everywhere: their shape, then their name
     in their colour. -->
{#snippet person(id: number)}
	<span class="person"><PlayerName {players} {id} label /></span>
{/snippet}

<style>
	.owed {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.owed-note {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.owed-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	/* A line, with a hairline above it. Its words run on as one sentence, so a payer with many
	   opponents wraps like text. */
	.owed-line {
		display: flex;
		align-items: center;
		min-height: 2rem;
		padding: var(--space-1) 0;
		border-top: 1px solid var(--color-border);
		font-size: var(--text-small);
	}
	.owed-to {
		color: var(--color-text-secondary);
	}
	.person {
		display: inline-flex;
	}
</style>
