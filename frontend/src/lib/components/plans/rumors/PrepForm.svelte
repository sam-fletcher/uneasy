<!-- Rumors/PrepForm.svelte
  Prep: target asset (any asset at the table) + the rumor text (a DRAFT, and
  optionally kept secret for now). An open rumor's text may be left blank and stated
  at the pre-roll; a secret one needs its words.

  The rumor's text never goes into the live draft (lib/plans/prepDraft.ts): the draft
  is read by the whole table as it is typed, and the box that keeps the rumor secret
  can be ticked after the words are. A watcher's copy shows the empty box.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { sendingAll, useSavedPrepText } from '#lib/savedText.svelte.js';
	import { spreadRumorsPrepDraft } from '#lib/plans/prepDraft.js';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import DifficultyList from '../DifficultyList.svelte';
	import AssetTypeIcon from '../../AssetTypeIcon.svelte';
	import StarMark from '#lib/components/shared/StarMark.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import LogMark from '../../LogMark.svelte';
	import { rumorRank, viewAtStop } from '#lib/plans/difficulty.js';
	import type { PlanContext } from '../types';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import FormField from '../FormField.svelte';
	import Checkbox from '#lib/components/shared/Checkbox.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(
		ctx.prepDraft as {
			filter_owner_id?: number | null;
			target_asset_id?: number | null;
			keep_secret?: boolean;
			secret_asset_id?: number | null;
		} | null,
	);

	let prepTargetAssetID = $state<number | null>(null);
	const prepNotes = useSavedPrepText(() => ctx, 'spread_rumors');
	let prepBusy = $state(false);
	let prepError = $state('');

	// "Keep it secret for now": the rumor text is written on the underside of one
	// of the preparer's own assets instead of announced openly. prepSecretAssetID
	// is which own asset holds it.
	// Saved with the words, though it is a tick and not typing: a secret rumor restored with
	// the box unticked would go out to the whole table on the next tap.
	const keptSecret = useSavedPrepText(() => ctx, 'spread_rumors:secret');
	const prepKeepSecret = $derived(keptSecret.value === 'yes');
	const setKeepSecret = (on: boolean) => (keptSecret.value = on ? 'yes' : '');
	let prepSecretAssetID = $state<number | null>(null);

	const intactAssets = $derived(assets.filter((a) => !a.is_destroyed));

	// The preparer's own intact assets — candidate holders for the secret.
	const ownIntactAssets = $derived(intactAssets.filter((a) => a.owner_id === currentPlayerID));

	// Owner filter for the asset picker. Rumours about your own assets are
	// allowed (preserves the dropdown's old behaviour), so every player —
	// including the current one — appears as a chip.
	let prepFilterOwnerID = $state<number | null>(null);
	const ownersWithAssets = $derived(players.filter((p) => intactAssets.some((a) => a.owner_id === p.id)));
	const filteredIntactAssets = $derived(
		prepFilterOwnerID == null ? [] : intactAssets.filter((a) => a.owner_id === prepFilterOwnerID),
	);

	// It matters whose screen this is because any asset that is not a main character is set by
	// THE PREPARER's esteem rank: `currentPlayerID`, on a copy as on their own form.
	// One row per intact asset of the chosen owner, each with the difficulty it would be: a main
	// character's is its owner's esteem from the hard end, any other asset's the preparer's own
	// esteem rank from the easy end (the piece turns round between two of one owner's assets).
	const assetRows = $derived(
		filteredIntactAssets.map((a) => {
			const source = rumorRank(a, currentPlayerID, ctx.rankings);
			return { id: a.id, view: source && viewAtStop(source) };
		}),
	);

	// Nobody is picked for the player. A second tap undoes the pick, and either way the asset
	// goes with it: it belonged to that player.
	function selectRumorOwner(pid: number) {
		prepFilterOwnerID = prepFilterOwnerID === pid ? null : pid;
		prepTargetAssetID = null;
	}

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (prepTargetAssetID == null) {
			prepError = 'Pick a target asset.';
			return;
		}
		// An open rumor may be left unwritten: it is stated at the pre-roll (book p.59;
		// rulings, Spread Rumors, 2026-11-26). A secret one always has words, so the
		// server refuses it blank too.
		if (prepKeepSecret && !prepNotes.value.trim()) {
			prepError = 'Write the rumor you are keeping secret.';
			return;
		}
		if (prepKeepSecret && prepSecretAssetID == null) {
			prepError = 'Pick one of your assets to hold it.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = sendingAll(prepNotes, keptSecret);
			await preparePlan(gameID, {
				plan_type: 'spread_rumors',
				target_asset_id: prepTargetAssetID,
				preparation_notes: prepNotes.value.trim(),
				secret_asset_id: prepKeepSecret ? prepSecretAssetID : undefined,
			});
			prepTargetAssetID = null;
			sent();
			prepSecretAssetID = null;
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
			await afterFailedMove(e, ctx.onPlansChanged);
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (!readOnly) return;
		prepFilterOwnerID = prepDraft?.filter_owner_id ?? null;
		prepTargetAssetID = prepDraft?.target_asset_id ?? null;
		setKeepSecret(prepDraft?.keep_secret ?? false);
		prepSecretAssetID = prepDraft?.secret_asset_id ?? null;
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		// Not prepNotes: the draft never carries the rumor's text (lib/plans/prepDraft.ts), so
		// typing it sends nothing.
		void prepFilterOwnerID;
		void prepTargetAssetID;
		void prepKeepSecret;
		void prepSecretAssetID;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft(
				spreadRumorsPrepDraft({
					filterOwnerID: prepFilterOwnerID,
					targetAssetID: prepTargetAssetID,
					keepSecret: prepKeepSecret,
					secretAssetID: prepSecretAssetID,
				}),
			);
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<FormField label="Target player">
			<PlayerChips
				players={ownersWithAssets}
				isActive={(p) => prepFilterOwnerID === p.id}
				onSelect={(p) => selectRumorOwner(p.id)}
				theirs={readOnly}
			/>
		</FormField>

		{#if prepFilterOwnerID != null}
			<FormField label="Target asset">
				{#if filteredIntactAssets.length === 0}
					<p class="choices-note muted">This player has no intact assets.</p>
				{:else}
					<DifficultyList
						items={assetRows}
						{players}
						selected={prepTargetAssetID}
						onSelect={(id) => (prepTargetAssetID = prepTargetAssetID === id ? null : id)}
						theirs={readOnly}
					>
						{#snippet title(id)}
							{const asset = $derived(filteredIntactAssets.find((a) => a.id === id))}
							{#if asset}
								{const notes = $derived((asset.marginalia ?? []).filter((m) => !m.is_torn).length)}
								<AssetTypeIcon type={asset.asset_type} />
								<!-- The asset card's own marks, after the name on the same line (round 20, R20-121): the
								     star, the orange die when leveraged, and the count of intact notes. The name and the
								     count are red at 0: a blank asset is destroyed outright by one break, and a leveraged
								     one can't serve the leverage option. A long name wraps rather than squeeze the chip. -->
								<span class={['asset-name-text', notes === 0 && 'no-notes']}>{asset.name}</span>
								<span class="asset-marks">
									{#if asset.is_main_character}<span class="main-star">
											<StarMark size={14} label="Main character" />
										</span>{/if}
									{#if asset.is_leveraged}
										<span
											class="lev-die"
											role="img"
											aria-label="Leveraged"
											title="Leveraged: spent for a roll until refreshed"
										>
											<DieMark size={16} />
										</span>
									{/if}
									<span
										class={['note-count', notes === 0 && 'no-notes']}
										title={`${notes} intact ${notes === 1 ? 'note' : 'notes'}`}
									>
										<span class="note-mark"><LogMark family="marginalia" /></span>{notes}
									</span>
								</span>
							{/if}
						{/snippet}
					</DifficultyList>
				{/if}
			</FormField>
		{/if}
		<!-- A watcher's copy draws the box empty. They are never sent the rumor's text, kept secret
		     or not: the draft is read by the whole table, and the box can be ticked after the words
		     are typed. -->
		<div class="prep-field">
			<RecordField>
				<label class="form-label">
					<span class="form-label-text">Rumor</span>
					<textarea
						rows={3}
						bind:value={prepNotes.value}
						class="form-textarea"
						maxlength={TEXT_LIMITS.NARRATIVE}
						placeholder="What are people starting to say? A scandal, a curse, a forgery?"></textarea>
				</label>
			</RecordField>
			<!-- An open rumor may be left unwritten until the roll (book p.59; rulings, Spread
			     Rumors, 2026-11-26). -->
			{#if !prepKeepSecret}<p class="choices-note muted">You can leave this blank until the roll.</p>{/if}
		</div>

		<Checkbox
			bind:checked={() => prepKeepSecret, setKeepSecret}
			theirs={readOnly}
			label="Keep it secret for now"
			description="Pick one of your assets to hold it as a secret until you spread it."
		/>

		{#if prepKeepSecret}
			<!-- Which asset holds it is public (the draft carries the id), so a copy draws the same
			     picker, with the preparer's pick marked. The text it holds is not: see above. -->
			<!-- Who has no asset is a fact, so a copy names them (design principle 10). -->
			{#snippet noHolder()}{#if readsAsYou(ctx, currentPlayerID)}You have{:else}<PlayerName
						{players}
						id={currentPlayerID}
						start
					/> has{/if} no intact asset to hold it.{/snippet}
			<CardPicker
				label="Held by"
				items={ownIntactAssets}
				{players}
				emptyMessage={noHolder}
				selected={prepSecretAssetID}
				onSelect={(id) => (prepSecretAssetID = id)}
				theirs={readOnly}
			/>
		{/if}

		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button
				class="action-btn primary"
				onclick={submitPrep}
				disabled={prepBusy ||
					prepTargetAssetID == null ||
					(prepKeepSecret && (!prepNotes.value.trim() || prepSecretAssetID == null))}
			>
				{prepBusy ? '…' : 'Prepare Spread Rumors'}
			</button>
		</div>
	</div>
</fieldset>

<style>
	/* The marks beside an asset's name in the list, as the asset card draws them: the star in deep gold,
	   the die in orange, the note count in text colour. They stay together and the name wraps first. */
	.asset-name-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.asset-marks {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		flex: none;
		font-size: var(--text-label);
	}
	.main-star {
		display: inline-flex;
		color: var(--color-accent);
	}
	.lev-die {
		display: inline-flex;
		color: var(--color-leveraged);
	}
	.note-count {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-variant-numeric: tabular-nums;
		color: var(--color-text);
	}
	.note-mark {
		display: inline-flex;
		width: 16px;
		height: 16px;
	}
	.note-mark :global(svg) {
		width: 100%;
		height: 100%;
	}
	/* Red at 0: nothing to tear, so one break destroys it. */
	.no-notes {
		color: var(--color-danger);
	}
</style>
