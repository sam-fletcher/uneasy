<!-- Duel/BoutsPhase.svelte
  The bout loop, drawn as two columns under a VS (Round 11, "The duel's bouts"):
  the preparer on the left and the opponent on the right, for every viewer.

      Bout 3 of 4
      hal           VS           ivy
      no dice won                4 dice won
      PLAYED                       one row per resolved bout, in order:
      Ser Ott  5 ↑tied   |   tied5  Thornfield      each side's asset, its die at
      River tolls 4 lost |   3 won  The Ivory Seal  32px, and WON / LOST / TIED under it
      REMAINING                    each side's stakes still in play:
      Blackwater Keep ▢  |   ▢ Dame Orr              yours are cards you tap

  One CSS grid holds the whole block, so a row's two cells are always the same
  height and the two dice of a bout face each other across the gap: the die sits
  at the inner edge of each cell, the name at the outer. Each asset cell is sized
  for two lines of name and clamps there with an ellipsis (the die and the
  sentence under the grid carry the rest; the cell's accessible name is the whole
  name). When one side has fewer stakes left, its cells in the extra rows are
  left blank rather than stretched, so the longer column simply carries on.

  A die is drawn ONCE, with its asset: no won pile and no tray. The score is in
  words under each name. A die's colour is its state (white in play, green won,
  red lost, grey tied) on this screen only; the word under it says the same, so
  colour is never the only signal. The logic (which die is won, lost or tied; the
  score) lives in ./shared.ts as pure functions with their own tests.

  Backend mirrors the carry-over logic in game.AccumulateDuelDice. Rules this
  screen states in words: the bout (book p.60: the opener stakes an asset and
  calls higher or lower, the opponent answers with one of theirs), a tie's dice
  waiting for the next winner, and a tie on the last bout losing them (RULINGS,
  Propose Duel: set-aside dice on the final bout are won by nobody).
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import CallArrow from '#lib/components/shared/CallArrow.svelte';
	import '#lib/components/shared/actionButton.css';
	import Chip from '#lib/components/shared/Chip.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import {
		boutDeclare,
		boutRespond,
		type Asset,
		type DuelBout,
		type DuelStake,
		type Plan,
		type Player,
	} from '#lib/api/index.js';
	import DieTile from '../shared/DieTile.svelte';
	import { playerName, assetName } from '../shared';
	import {
		computeAccumulated,
		countWord,
		playedRows,
		scoreWords,
		setAsideDice,
		type DuelRes,
		type PlayedDie,
	} from './shared';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';
	import { afterFailedMove, waitAWhile } from '#lib/plans/stepError.js';

	let {
		plan,
		duelRes,
		players,
		assets,
		currentPlayerID,
		viewerID,
		amParticipant,
		preparerStakes,
		targetStakes,
		bouts,
		myUnresolvedStakes,
		onPlansChanged,
		onRefresh,
	}: {
		plan: Plan;
		duelRes: DuelRes;
		players: Player[];
		assets: Asset[];
		/** Who the screen is drawn as: the player whose turn it is, in a watcher's copy. */
		currentPlayerID: number | null;
		/** The real viewer. A stake's die is the viewer's to read when it is the viewer's OWN,
		 *  whoever the screen is drawn as: never decide it from `currentPlayerID`. */
		viewerID?: number | null;
		amParticipant: boolean;
		preparerStakes: DuelStake[];
		targetStakes: DuelStake[];
		bouts: DuelBout[];
		myUnresolvedStakes: DuelStake[];
		onPlansChanged: () => void;
		onRefresh: () => Promise<void> | void;
	} = $props();

	const accumulated = $derived(computeAccumulated(bouts, plan.preparer_id));
	// Tied dice waiting for the next bout's winner: the opener's sentence says so.
	const waitingDice = $derived(setAsideDice(bouts, plan.preparer_id).length);
	const played = $derived(playedRows(bouts, plan.preparer_id));

	// Bouts run until the shorter side exhausts its stakes, so the total is
	// the smaller of the two full stake counts (each bout — win or tie —
	// resolves exactly one stake per side). Mirrors game.duel's loop bound.
	const totalBouts = $derived(Math.min(preparerStakes.length, targetStakes.length));

	const latestBout = $derived(bouts.length === 0 ? null : bouts[bouts.length - 1]);
	const boutInProgress = $derived(latestBout != null && latestBout.resolved_at == null);
	// A tie on the last bout has no later winner to hand the set-aside dice to.
	const isFinalBout = $derived(duelRes.currentBout + (boutInProgress ? 0 : 1) >= totalBouts);

	const viewer = $derived(viewerID === undefined ? currentPlayerID : viewerID);
	const readerID = useReader();
	const currentActorID = $derived(boutInProgress ? (latestBout?.responder_id ?? null) : duelRes.initiativeID);
	const isMyTurn = $derived(amParticipant && currentPlayerID != null && currentActorID === currentPlayerID);

	// ── The open declaration ─────────────────────────────────────────────────
	// A declared, unresolved bout is a public call — which stake was opened
	// with, and "high" or "low" — that the responder is choosing an answer to.
	// The declarer's die stays hidden (the server masks it); the call does not.
	const openCall = $derived(
		boutInProgress && latestBout != null
			? {
					declarerID: latestBout.declarer_id,
					responderID: latestBout.responder_id,
					stakeID: latestBout.declarer_stake_id,
					call: (latestBout.declaration ?? 'high') as 'high' | 'low',
				}
			: null,
	);
	// The UI says higher/lower everywhere (the declarer's own picker, below); the
	// wire value and the action log say high/low, the rules' word.
	const callWord = (d: 'high' | 'low') => (d === 'low' ? 'lower' : 'higher');

	const stakeAssetID = (stakeID: number): number | null =>
		[...preparerStakes, ...targetStakes].find((x) => x.id === stakeID)?.asset_id ?? null;
	const stakeName = (stakeID: number): string => {
		const id = stakeAssetID(stakeID);
		return id == null ? '' : assetName(assets, id);
	};

	// ── The Remaining rows ───────────────────────────────────────────────────
	// Each side's stakes still in play, in stake order. A stake can be read by
	// its owner only (the server masks the rest), and the stake that opened the
	// open bout shows its call in place of its face for everyone.
	type RemainingStake = {
		id: number;
		assetID: number | null;
		name: string;
		die: number | null;
		call: 'high' | 'low' | null;
	};
	function viewRemaining(s: DuelStake): RemainingStake {
		const mine = viewer != null && s.player_id === viewer;
		return {
			id: s.id,
			assetID: s.asset_id,
			name: assetName(assets, s.asset_id),
			// The server masks the other side's die; a face is drawn only on the viewer's own
			// stakes as well, so a leaked value could never reach the page from here.
			die: mine ? s.hidden_die : null,
			call: openCall != null && openCall.stakeID === s.id ? openCall.call : null,
		};
	}
	const prepRemaining = $derived(preparerStakes.filter((s) => !s.is_resolved).map(viewRemaining));
	const targRemaining = $derived(targetStakes.filter((s) => !s.is_resolved).map(viewRemaining));
	const remainingRows = $derived(
		Array.from({ length: Math.max(prepRemaining.length, targRemaining.length) }, (_, i) => ({
			prep: prepRemaining[i] ?? null,
			targ: targRemaining[i] ?? null,
		})),
	);

	// What a die's tile says to a screen reader: whose it is and where it stands.
	function playedLabel(d: PlayedDie, ownerID: number | null): string {
		const opener = d.opened != null ? `, opened the bout calling ${callWord(d.opened)}` : '';
		return `${playerName(players, ownerID)}'s die under ${stakeName(d.stakeID)}, ${d.status}${opener}`;
	}
	// A stake I can tap is a button that already says the asset's name, so its die adds only the
	// die, not a second "Your die under <name>".
	function cardDieLabel(v: RemainingStake): string {
		if (v.call != null) return `opened the bout calling ${callWord(v.call)}`;
		return v.die == null ? 'hidden die' : `die ${v.die}`;
	}
	function remainingLabel(v: RemainingStake, ownerID: number | null): string {
		// A fact about whose die it is: named in a watcher's copy (design principle 10).
		const mine = ownerID != null && ownerID === readerID();
		const owner = mine ? 'Your' : `${playerName(players, ownerID)}'s`;
		if (v.call != null) return `${owner} die under ${v.name}, opened the bout calling ${callWord(v.call)}`;
		return v.die == null ? `${owner} hidden die under ${v.name}` : `${owner} die under ${v.name}`;
	}

	// ── Declare / respond selection ──────────────────────────────────────────
	// The viewer picks a stake by tapping one of their own cards in Remaining;
	// pickedStakeID holds the chosen stake.
	let pickedStakeID = $state<number | null>(null);

	function togglePick(stakeID: number) {
		pickedStakeID = pickedStakeID === stakeID ? null : stakeID;
	}

	let pickedDeclaration = $state<'high' | 'low'>('high');
	// What was picked belongs to the bout it was picked in: the next starts from "Higher" with nothing
	// picked, also when the page learns of it from a reload after a lost answer. The error line too
	// (#lib/plans/stepLine).
	const boutStep = $derived(`${plan.id}:${latestBout?.id}:${boutInProgress}`);
	$effect(() => {
		void boutStep;
		pickedDeclaration = 'high';
		pickedStakeID = null;
	});
	let boutBusy = $state(false);
	const boutLine = new StepLine(() => boutStep);

	/** Whether the panel leaves its read's line `words` unsaid: the button here is saying them, or a move is out
	 *  and its answer will say what is wrong (a failed move reads the duel again). One lost connection, one line. */
	export function speaksFor(words: string): boolean {
		return boutBusy || boutLine.text === words;
	}

	async function submitDeclare() {
		if (boutBusy || pickedStakeID == null) return;
		boutBusy = true;
		boutLine.text = '';
		try {
			await boutDeclare(plan.id, pickedStakeID, pickedDeclaration);
			pickedStakeID = null;
			onPlansChanged();
			await onRefresh();
		} catch (e) {
			boutLine.text = e instanceof Error ? e.message : 'Could not declare bout.';
			await afterFailedMove(e, onPlansChanged);
			await waitAWhile(onRefresh());
		} finally {
			boutBusy = false;
		}
	}
	async function submitRespond() {
		if (boutBusy || pickedStakeID == null) return;
		boutBusy = true;
		boutLine.text = '';
		try {
			await boutRespond(plan.id, pickedStakeID);
			pickedStakeID = null;
			onPlansChanged();
			await onRefresh();
		} catch (e) {
			boutLine.text = e instanceof Error ? e.message : 'Could not respond.';
			await afterFailedMove(e, onPlansChanged);
			await waitAWhile(onRefresh());
		} finally {
			boutBusy = false;
		}
	}
</script>

{#snippet nameCell(sidePlayerID: number | null, won: number)}
	<div class="who">
		<span class="who-name"><PlayerName {players} id={sidePlayerID} label /></span>
		<span class="who-score">{scoreWords(won)}</span>
	</div>
{/snippet}

<!-- One side's die in a Played row: the tile, then its word. The arrow before the
     word marks the die that opened the bout, which is why a lower die can have won. -->
{#snippet playedCell(d: PlayedDie, ownerID: number | null, right: boolean)}
	<div class="cell stake-line resolved" class:right class:is-mine={viewer != null && ownerID === viewer}>
		<span class="cell-name"><AssetName name={stakeName(d.stakeID)} id={stakeAssetID(d.stakeID)} /></span>
		<span class="die-col">
			<DieTile face={d.die} status={d.status} label={playedLabel(d, ownerID)} />
			<span class="die-word" data-status={d.status}>
				{#if d.opened}<CallArrow call={d.opened} size={12} bold />{/if}{d.status}
			</span>
		</span>
	</div>
{/snippet}

{#snippet remainingCell(v: RemainingStake | null, ownerID: number | null, right: boolean)}
	{#if v == null}
		<div class="blank"></div>
	{:else if isMyTurn && currentPlayerID != null && ownerID === currentPlayerID}
		<!-- A stake of mine I can play: a control, so it has the control's border. Picked is
		     the bright gold border alone: the card shares its row with another column and
		     the name needs the width, so no tick (Round 11). `stake-line pick` are the hooks
		     the specs count the stakes and press a pick by. The card is a button that names
		     an asset, so the name is italic like every other mention (ruled 2026-12-01); only
		     an asset's own card keeps its name upright. -->
		<OptionCard
			class={['stake-line', 'pick', 'bout-card', viewer != null && ownerID === viewer && 'is-mine', right && 'right']}
			selected={pickedStakeID === v.id}
			tick={false}
			onclick={() => togglePick(v.id)}
		>
			{#snippet title()}<AssetName name={v.name} />{/snippet}
			{#snippet aside()}
				<span class="die-col"><DieTile face={v.die} status="play" call={v.call} label={cardDieLabel(v)} /></span>
			{/snippet}
		</OptionCard>
	{:else}
		<div class="cell stake-line" class:right class:is-mine={viewer != null && ownerID === viewer}>
			<span class="cell-name"><AssetName name={v.name} id={v.assetID} /></span>
			<span class="die-col">
				<DieTile face={v.die} status="play" call={v.call} label={remainingLabel(v, ownerID)} />
			</span>
		</div>
	{/if}
{/snippet}

<div class="choices-section">
	<!-- Who must act is the step heading's who-line; the button says declare or respond. -->
	<div class="bout-grid">
		<p class="choices-header span centred">Bout {duelRes.currentBout + (boutInProgress ? 0 : 1)} of {totalBouts}</p>

		{@render nameCell(plan.preparer_id, accumulated.prep.length)}
		<span class="vs" aria-hidden="true">VS</span>
		{@render nameCell(plan.target_player_id, accumulated.targ.length)}

		{#if played.length > 0}
			<p class="grid-label span">Played</p>
			{#each played as row (row.boutNumber)}
				{@render playedCell(row.prep, plan.preparer_id, false)}
				<div></div>
				{@render playedCell(row.targ, plan.target_player_id, true)}
			{/each}
		{/if}

		{#if remainingRows.length > 0}
			<p class="grid-label span">Remaining</p>
			{#each remainingRows as row, i (i)}
				{@render remainingCell(row.prep, plan.preparer_id, false)}
				<div></div>
				{@render remainingCell(row.targ, plan.target_player_id, true)}
			{/each}
		{/if}
	</div>

	<!-- The step's text, directly above its button. -->
	{#if openCall}
		<!-- The public call, in one sentence. The responder reads it, then answers; anyone else
		     reads who answers. (`{' '}`: Svelte trims whitespace at an {#if} edge.) -->
		<p class="ft-prompt">
			<PlayerName {players} id={openCall.declarerID} /> calls <CallArrow
				call={openCall.call}
				size={16}
			/>{' '}{callWord(openCall.call)} with <AssetName
				name={stakeName(openCall.stakeID)}
				id={stakeAssetID(openCall.stakeID)}
			/>.{#if !isMyTurn}{' '}<PlayerName {players} id={openCall.responderID} /> answers.{/if}
		</p>
	{:else if isMyTurn && myUnresolvedStakes.length > 0}
		<p class="ft-prompt">
			Open with one of your assets, and call whether its die is higher or lower than the one it faces.{#if waitingDice > 0}{' '}The
				winner also takes the {countWord(waitingDice)} tied dice.{/if}
		</p>
	{/if}

	{#if isFinalBout}
		<!-- A tie on the last bout has no later winner to take the set-aside dice. -->
		<p class="choices-note">This is the last bout. If it ties, its dice are lost.</p>
	{/if}

	{#if isMyTurn && myUnresolvedStakes.length > 0}
		<div class="plan-form">
			{#if !boutInProgress}
				<div class="chip-row" role="group" aria-label="Your call">
					<Chip selected={pickedDeclaration === 'high'} onclick={() => (pickedDeclaration = 'high')}>Higher</Chip>
					<Chip selected={pickedDeclaration === 'low'} onclick={() => (pickedDeclaration = 'low')}>Lower</Chip>
				</div>
			{/if}
			{#if boutLine.text}<ErrorText message={boutLine.text} variant="panel" />{/if}
			<button
				class="action-btn primary"
				onclick={boutInProgress ? submitRespond : submitDeclare}
				disabled={boutBusy || pickedStakeID == null}
			>
				{boutBusy ? '…' : boutInProgress ? 'Respond' : 'Declare'}
			</button>
		</div>
	{/if}
</div>

<style>
	/* One grid for the whole block: a row's two cells are the same height, and the
	   sub-headings line up. The middle column is the gap the two dice face each other
	   across, and holds the VS. */
	.bout-grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 1.5rem minmax(0, 1fr);
		row-gap: var(--space-2);
		align-items: stretch;
	}
	.span {
		grid-column: 1 / -1;
	}
	.centred {
		text-align: center;
	}

	/* Played and Remaining: faint, centred labels. They name a group, not the step. */
	.grid-label {
		grid-column: 1 / -1;
		margin: var(--space-2) 0 0;
		text-align: center;
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-faint);
	}

	/* A duellist: their name centred over the column, the score in words beneath. */
	.who {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
		text-align: center;
	}
	.who-name {
		font-size: var(--text-heading);
		overflow-wrap: anywhere;
	}
	.who-score {
		font-size: var(--text-small);
		color: var(--color-text-faint);
	}

	/* The deep-gold VS between the two names, after the set piece. It is decoration:
	   the columns already say who is who. */
	.vs {
		align-self: start;
		padding-top: var(--space-1);
		text-align: center;
		font-size: var(--text-small);
		letter-spacing: 0.12em;
		color: var(--color-text-gold);
	}

	/* A stake that is not mine to play is a plain row: its name and its die. Sized for
	   two lines of name. In the right column the die comes first, so the two dice of a
	   bout sit at the inner edges, facing each other. */
	.cell {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		box-sizing: border-box;
		min-height: 3.75rem;
		padding: var(--space-1) 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-body);
		color: var(--color-text);
	}
	.cell.right {
		flex-direction: row-reverse;
	}
	.cell.resolved .cell-name {
		color: var(--color-text-secondary);
	}
	.blank {
		min-height: 3.75rem;
	}

	/* The name clamps at two lines, with an ellipsis. */
	.cell-name,
	.bout-grid :global(.bout-card .option-title) {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	/* My stakes I can play: the shared option card, in half a row. */
	.bout-grid :global(.bout-card) {
		box-sizing: border-box;
		min-height: 3.75rem;
		padding: var(--space-1) var(--space-2);
		gap: var(--space-2);
	}
	.bout-grid :global(.bout-card.right) {
		flex-direction: row-reverse;
	}

	/* The die and its word, in a column the width of a tap so every die lines up. */
	.die-col {
		flex: none;
		width: var(--size-tap);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-1);
	}
	/* WON / LOST / TIED: the state, in words and in the die's own colour. Small capitals
	   like every status word, but they take the state colour here, tied included. */
	.die-word {
		height: 14px;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		white-space: nowrap;
		color: var(--color-text);
	}
	.die-word[data-status='won'] {
		color: var(--color-success);
	}
	.die-word[data-status='lost'] {
		color: var(--color-danger);
	}
	.die-word[data-status='tied'] {
		color: var(--color-text-faint);
	}
</style>
