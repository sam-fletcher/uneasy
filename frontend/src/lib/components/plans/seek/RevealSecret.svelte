<!-- Seek/RevealSecret.svelte
  Sub-step: reveal an asset's secrets. The target is another player's asset ("ask a
  player to show you the underside of a specific one of their assets"), never the
  preparer's own. Only the choice actor works it; everyone else sees the same picker
  greyed out and read-only.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { getSeekRevealMarks, revealSecret, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import type { SentMove } from '#lib/plans/unansweredMove.svelte.js';
	import { SECRET_READ_EVENTS } from '#lib/sync/ws.js';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { forfeitStep, LAST_STEP_TEXT as lastText, type SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';

	let {
		ctx,
		plan,
		scene,
		drafts,
		error = $bindable(''),
		initialReadsAll = null,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
		/** The assets the preparer already reads in full, as the server last said. Only a test sets it:
		 *  the fetch runs in an effect, which a server render never runs. */
		initialReadsAll?: number[] | null;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const canSubflow = $derived(scene.amChoiceActor);
	const rsRemaining = $derived(scene.rsRemaining);

	let rsBusy = $state(false);
	// A pick no longer on offer is not a pick.
	const picked = $derived(scene.revealableAssets.some((a) => a.id === drafts.rsAssetID) ? drafts.rsAssetID : null);

	// Which assets the preparer already reads in full: the reveal's secrets go to the preparer's seat,
	// so a Make Demands stand-in picking for it can't tell from their own readable set. The server says,
	// per asset, and only to whoever fills that seat. It is public already (every grant is broadcast with
	// its asset and player), so this adds one yes/no per asset, never text or a count. The list stays
	// whole and marked, never shortened: wasting the preparer's pick is a legitimate move (design
	// principle 9, "Who a step may be aimed at"; owner, 2026-12-19). The preparer's own list is already
	// trimmed from what they know, so they ask for nothing; a watcher's copy stays unmarked.
	let readsAll = $state<number[] | null>(untrack(() => initialReadsAll));
	const wantsMarks = $derived(canSubflow && !scene.isPreparer && !ctx.copy && rsRemaining > 0);
	let marksAsked = 0;
	async function refreshMarks() {
		const asked = ++marksAsked;
		try {
			const res = await getSeekRevealMarks(plan.id);
			// An older answer never overwrites a newer one.
			if (asked === marksAsked) readsAll = res.reads_all_asset_ids;
		} catch {
			// No marks, then: the list is the same without them.
		}
	}
	// Another plan's picker asks afresh, and this one asks again whenever the page loads the plans, which is how
	// a phone that was away learns of a grant: each new plan object, not each new id. Keyed on the id's value
	// it would not.
	$effect(() => {
		void plan.id;
		if (wantsMarks) void untrack(refreshMarks);
	});
	// A grant or a new secret changes who reads what. An effect, not useWindowEvents: that one
	// unsubscribes in onDestroy, which a server render runs with no window.
	$effect(() => {
		const onChange = () => {
			if (wantsMarks) void refreshMarks();
		};
		const names = SECRET_READ_EVENTS.map((e) => `uneasy:${e}`);
		for (const n of names) window.addEventListener(n, onChange);
		return () => {
			for (const n of names) window.removeEventListener(n, onChange);
		};
	});

	async function submitRevealSecret(p: Plan) {
		if (rsBusy || picked == null) return;
		rsBusy = true;
		error = '';
		let move: SentMove | undefined;
		try {
			const assetID = picked;
			move = drafts.owed.reveal.send(
				scene.done.reveal,
				assetID,
				() => {
					if (drafts.rsAssetID === assetID) drafts.rsAssetID = null;
				},
				{ compared: true },
			);
			const { done } = await revealSecret(p.id, assetID, move.step);
			move.taken(done);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not reveal secret.';
			move?.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			rsBusy = false;
		}
	}
</script>

{#snippet alreadyReads()}<PlayerName {players} id={plan.preparer_id} /> already reads every secret here{/snippet}

<div class="plan-form">
	<p class="choices-header">Reveal an asset's secrets</p>
	<p class="choices-note">{rsRemaining} remaining.</p>
	<CardPicker
		label="Asset"
		items={scene.revealableAssets}
		{players}
		emptyMessage="No asset's secrets remain to learn."
		showOwner
		noteFor={wantsMarks && readsAll ? (a) => (readsAll?.includes(a.id) ? alreadyReads : undefined) : undefined}
		selected={picked}
		onSelect={(id) => (drafts.rsAssetID = id)}
	/>
	{#if canSubflow}
		{#if scene.revealableAssets.length === 0}
			<!-- The empty picker above says why; this says what it means for the pick. -->
			<p class="choices-note muted">This pick has no valid target.</p>
			<button
				class="action-btn primary"
				onclick={() => forfeitStep(drafts, plan.id, 'reveal_secret', onPlansChanged, (m) => (error = m))}
				disabled={drafts.forfeitBusy}
			>
				{drafts.forfeitBusy ? '…' : 'Skip — no valid targets'}
			</button>
			<EndsNote show={scene.totalOwed === rsRemaining} text={lastText} />
		{:else}
			<button class="action-btn primary" onclick={() => submitRevealSecret(plan)} disabled={rsBusy || picked == null}>
				{rsBusy ? '…' : 'Reveal secrets'}
			</button>
			<EndsNote show={scene.totalOwed === 1} text={lastText} />
		{/if}
	{/if}
</div>
