<!-- BattleCostForm.svelte
  Shared cost-of-battle picker used in two places:
   - cost mode: per-row cost-of-battle (break / leverage / propose peace),
     with optional surrender-after-payment toggle. Its own button pays.
   - entry mode: how a player joining a war pays against one opponent (break /
     leverage only). Joining and paying are one action (owner, 2026-11-30), and the
     page's button ("Join alice's side") makes it, so the form has no button: it
     reports what is picked through `onChange` (null until it is a whole payment).
     One form per opponent, each fixed to its opponent with `fixedOpponentID`.

  A payment that leaves the payer with nothing is a surrender (RULINGS, Make War, owner
  2026-12-02; the server decides, in mwPayBattleCostInTx, and answers a stale form with a 409).
  This form mirrors it in cost mode from `liveAssetCount`: when the picked break would destroy
  their last asset, "Surrender after this payment" is ticked and locked, with the reason.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import type { Player, Asset } from '#lib/api/index.js';
	import Checkbox from '#lib/components/shared/Checkbox.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { untrack } from 'svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import { playerName } from '../shared';
	import { useSavedText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	export type BattleSubmission =
		| { kind: 'peace'; terms: string }
		| { kind: 'battle'; opponent_id: number; choice: 'break_asset'; marginalia_id: number; surrender: boolean }
		| {
				kind: 'battle';
				opponent_id: number;
				choice: 'leverage_two';
				asset_id_1: number;
				asset_id_2: number;
				surrender: boolean;
		  };

	interface Props {
		mode: 'cost' | 'entry';
		opponents: number[];
		players: Player[];
		/** Who pays: the player this form is drawn as. They read "you"; a watcher's copy names
		 *  them (design principle 10). */
		payerID: number;
		/** Assets owned by the current player with at least one intact
		 *  marginalia. Each intact marginalia becomes a tap target via
		 *  AssetCardSelectable's marginalia-pick mode. */
		marginaliaAssets: Asset[];
		/** Current player's unleveraged assets — candidates for leverage_two. */
		unleveraged: Asset[];
		allowPeace: boolean;
		/** The payer was refused, or withdrew, in this war this row: Propose peace is shut. */
		peaceBarred?: boolean;
		allowSurrender: boolean;
		/** Cost mode: how many live (not destroyed) assets the payer owns. Left out in entry
		 *  mode, where a joiner's payments never carry a surrender. */
		liveAssetCount?: number;
		submitLabel?: string; // defaults inferred from mode/kind
		/** Cost mode: the button's action. Unused when `onChange` is given. */
		onSubmit?: (s: BattleSubmission) => Promise<void>;
		/** Where the peace terms are saved after `plan:` (lib/savedText). Left out: memory only. */
		saveAs?: string | null;
		/** Entry mode: the opponent this form pays against. The opponent row is not
		 *  drawn, and the "How you pay" label names them. */
		fixedOpponentID?: number;
		/** Entry mode: told the payment as it stands (null while it is incomplete).
		 *  With it the form draws no button. */
		onChange?: (s: BattleSubmission | null) => void;
	}

	let {
		mode,
		opponents,
		players,
		payerID,
		marginaliaAssets,
		unleveraged,
		allowPeace,
		peaceBarred = false,
		allowSurrender,
		liveAssetCount,
		submitLabel,
		onSubmit,
		fixedOpponentID,
		onChange,
		saveAs = null,
	}: Props = $props();

	type Kind = 'break_asset' | 'leverage_two' | 'propose_peace';
	let pickedOpponentID = $state<number | null>(null);
	const opponentID = $derived(fixedOpponentID ?? pickedOpponentID);
	let kind = $state<Kind>('break_asset');
	let marginaliaID = $state<number | null>(null);
	let leverageIDs = $state<number[]>([]);
	let surrender = $state(false);
	const peaceTerms = useSavedText(() => (saveAs == null ? null : `plan:${saveAs}`));
	let busy = $state(false);

	// The picked break would tear the last intact note of the payer's only asset.
	const lastAssetBreak = $derived.by(() => {
		if (mode !== 'cost' || !allowSurrender || liveAssetCount !== 1) return false;
		if (kind !== 'break_asset' || marginaliaID == null) return false;
		const asset = marginaliaAssets.find((a) => a.marginalia.some((m) => m.id === marginaliaID));
		return asset != null && asset.marginalia.filter((m) => !m.is_torn).length === 1;
	});

	const submittable = $derived.by(() => {
		if (kind === 'propose_peace') return !peaceBarred && peaceTerms.value.trim().length > 0;
		if (opponentID == null) return false;
		if (kind === 'break_asset') return marginaliaID != null;
		return leverageIDs.length === 2;
	});

	// What is picked, as a whole payment, or null. The one place a submission is built.
	const current = $derived.by<BattleSubmission | null>(() => {
		if (!submittable) return null;
		if (kind === 'propose_peace') return { kind: 'peace', terms: peaceTerms.value.trim() };
		if (kind === 'break_asset') {
			return {
				kind: 'battle',
				opponent_id: opponentID!,
				choice: 'break_asset',
				marginalia_id: marginaliaID!,
				surrender: allowSurrender && (surrender || lastAssetBreak),
			};
		}
		return {
			kind: 'battle',
			opponent_id: opponentID!,
			choice: 'leverage_two',
			asset_id_1: leverageIDs[0],
			asset_id_2: leverageIDs[1],
			surrender: allowSurrender && (surrender || lastAssetBreak),
		};
	});

	// `untrack`: the parent's handler reads and writes its own state, which would
	// otherwise make this effect depend on it and run again on every write.
	$effect(() => {
		const s = current;
		untrack(() => onChange?.(s));
	});

	// What is picked must still be on offer: an opponent no longer owed (paid, or gone), a note torn, or an asset
	// leveraged or taken, since it was picked
	// (a joiner's payment waits while the play area moves on, and the server answers a stale one with a
	// 409). The pick is dropped, so the form shows what is really picked.
	$effect(() => {
		if (pickedOpponentID != null && !opponents.includes(pickedOpponentID)) {
			pickedOpponentID = null;
			// What was ticked was the payment against them. A tear and a surrender can't be taken
			// back, so none of it is carried to another opponent.
			reset();
		}
		const note = marginaliaID;
		if (note != null && !marginaliaAssets.some((a) => a.marginalia.some((m) => m.id === note && !m.is_torn))) {
			marginaliaID = null;
		}
		const kept = leverageIDs.filter((id) => unleveraged.some((a) => a.id === id));
		if (kept.length !== leverageIDs.length) leverageIDs = kept;
	});

	function reset() {
		marginaliaID = null;
		leverageIDs = [];
		surrender = false;
	}

	function setKind(k: Kind) {
		kind = k;
		reset();
	}

	async function submit() {
		if (!current || busy || !onSubmit) return;
		busy = true;
		const paid = JSON.stringify(current);
		// Terms typed for a peace proposal stay saved when a battle cost is what was paid.
		const sent = current.kind === 'peace' ? peaceTerms.sendingUnlessEdited() : null;
		try {
			await onSubmit(current);
			sent?.();
			// The parent has the table again by now, so what is picked may be the next payment's.
			if (JSON.stringify(current) === paid) reset();
		} catch {
			// The parent's handler has already said what went wrong (it throws so that the form is not reset): the
			// form keeps what was picked. Left uncaught it was a rejection nothing handled.
		} finally {
			busy = false;
		}
	}

	const readerID = useReader();
	const asYou = $derived(readerID() === payerID);
	const payerName = $derived(playerName(players, payerID));

	const defaultLabel = $derived(kind === 'propose_peace' ? 'Propose peace' : 'Pay cost');

	const opponentPlayers = $derived(
		opponents.map((id) => players.find((p) => p.id === id)).filter((p): p is Player => p != null),
	);
</script>

{#snippet payLabel()}
	How you pay{#if fixedOpponentID != null}&nbsp;against <PlayerName {players} id={fixedOpponentID} />{/if}
{/snippet}

<FormField label={payLabel} section>
	<div class="chip-row">
		<Chip selected={kind === 'break_asset'} onclick={() => setKind('break_asset')}>Break an asset</Chip>
		<Chip selected={kind === 'leverage_two'} onclick={() => setKind('leverage_two')}>Leverage two</Chip>
		{#if allowPeace}
			<Chip selected={kind === 'propose_peace'} disabled={peaceBarred} onclick={() => setKind('propose_peace')}>
				Propose peace
			</Chip>
		{/if}
	</div>
	<!-- What the pick means, under it: the same two steps as joining a war. A barred payer left on Propose
	     peace reads only that they are barred, not what offering would do. -->
	{#if kind !== 'propose_peace' || !peaceBarred}
		<p class="pay-note">
			{#if kind === 'break_asset'}
				Tear one of your marginalia.
			{:else if kind === 'leverage_two'}
				Leverage two of your un-leveraged assets.
			{:else}
				<!-- A refusal or a withdrawal costs the row and the next offer (RULINGS, Make War, owner 2027-01-01). -->
				Open a vote on terms. If anyone refuses them, or {asYou ? 'you withdraw' : `${payerName} withdraws`} them,
				{asYou ? 'you still pay' : `${payerName} still pays`} this row by one of the options above, and can't propose peace
				in this war again until the next row.
			{/if}
		</p>
	{/if}
	{#if allowPeace && peaceBarred}
		<p class="pay-note">
			{asYou ? 'You' : payerName} can't propose peace in this war again until the next row.
		</p>
	{/if}
</FormField>

<!-- How before whom: proposing peace has no opponent ("The war's screens", owner, 2027-01-01),
     so the pick is put away while it is chosen, and kept for a change of mind. -->
{#if fixedOpponentID == null && opponents.length > 0 && kind !== 'propose_peace'}
	<FormField label="Opponent">
		<PlayerChips
			players={opponentPlayers}
			isActive={(p) => pickedOpponentID === p.id}
			onSelect={(p) => (pickedOpponentID = pickedOpponentID === p.id ? null : p.id)}
		/>
	</FormField>
{/if}

{#if kind === 'break_asset'}
	<CardPicker
		label="Marginalium to tear"
		items={marginaliaAssets}
		{players}
		emptyMessage={asYou ? 'You have no intact marginalia.' : `${payerName} has no intact marginalia.`}
		marginaliaMode
		selectedMarginaliaID={marginaliaID}
		onSelectMarginalia={(mID) => (marginaliaID = mID)}
	/>
{:else if kind === 'leverage_two'}
	{#if unleveraged.length < 2}
		<FormField label="Pick two assets to leverage">
			<p class="pay-note">You don't have two un-leveraged assets available.</p>
		</FormField>
	{:else}
		<CardPicker
			label="Pick two assets to leverage"
			items={unleveraged}
			{players}
			multi
			max={2}
			selectedMulti={leverageIDs}
			onSelectMulti={(ids) => (leverageIDs = ids)}
		/>
	{/if}
{:else}
	<RecordField>
		<label class="form-label">
			<span class="choices-header">Peace terms</span>
			<textarea
				rows={3}
				bind:value={peaceTerms.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Describe the terms you propose…"></textarea>
		</label>
	</RecordField>
{/if}

{#if allowSurrender}
	<!-- Surrender is irreversible, so what it does is said in words on the screen:
	     a `title` can't be read on a phone. Peace has nothing to surrender from. A forced
	     surrender is ticked and locked, with its reason (RULINGS, Make War, owner 2026-12-02),
	     and says nothing of spoils: there is nothing left to take. -->
	<Checkbox
		bind:checked={() => surrender || lastAssetBreak, (v) => (surrender = v)}
		disabled={lastAssetBreak || kind === 'propose_peace'}
		label="Surrender after this payment"
		description={lastAssetBreak
			? undefined
			: asYou
				? "After this payment you surrender: each opponent who hasn't surrendered takes one asset of their choice from you."
				: `After this payment ${payerName} surrenders: each opponent who hasn't surrendered takes one asset of their choice from ${payerName}.`}
		reason={lastAssetBreak
			? 'This break destroys your last asset, so you surrender.'
			: "Doesn't apply when proposing peace."}
	/>
{/if}

{#if !onChange}
	<button class="action-btn primary" onclick={submit} disabled={busy || !submittable}>
		{busy ? '…' : (submitLabel ?? defaultLabel)}
	</button>
{/if}

<style>
	.pay-note {
		margin: var(--space-1) 0 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
