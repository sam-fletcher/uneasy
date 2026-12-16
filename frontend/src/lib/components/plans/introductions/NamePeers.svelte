<!-- Introductions/NamePeers.svelte
  Pre-roll: the preparer names each of the peers they are introducing, and sends them all
  at once; that move casts the dice. What has been typed is kept until it is taken, so it
  survives a refresh. Mounted for as long as the naming window is open and the viewer is
  the preparer.
-->
<script lang="ts">
	import { finalizeIntroductionsPeers, getAssetSuggestions, type Plan } from '#lib/api/index.js';
	import SuggestionPicker from '../../SuggestionPicker.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';
	import { SavedJson, stringList, useSavedPlanText } from '#lib/savedText.svelte.js';
	import { isRefusal } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Deliberately its own derived value and not the scene: the effect below must re-run
	// when this changes, and not when some other part of the table does (a new scene object
	// is built on every change anywhere at the table).
	const total = $derived(scene.miPeerCountTarget);

	// What has been typed, by slot, saved as one entry.
	const typed = new SavedJson(
		useSavedPlanText(
			() => ctx,
			() => `${plan.id}:peers`,
		),
		stringList,
		[],
	);
	const peerNames = $derived(Array.from({ length: total }, (_, i) => typed.value[i] ?? ''));
	function setPeerName(i: number, name: string) {
		const next = [...peerNames];
		next[i] = name;
		typed.value = next.every((n) => n === '') ? [] : next;
	}
	let peersBusy = $state(false);
	let peersError = $state('');

	// Peer-name suggestions, one independent pool per slot: the slots are named
	// separately, so a reroll in one peer's picker must leave the others alone.
	// Fetched once the naming step appears for the preparer.
	let peerNameSuggestions = $state<string[][]>([]);
	let peerNameSuggLoading = $state(false);
	// Index of the slot currently rerolling, or null. One at a time is enough —
	// the button is only reachable in the slot the player is tapping.
	let peerNameRerolling = $state<number | null>(null);

	// null on failure, so callers can tell "no pool came back" from "the pool
	// is genuinely empty" and leave an existing one untouched.
	async function fetchPeerNamePool(): Promise<string[] | null> {
		try {
			return (await getAssetSuggestions(gameID, 'peer', 'name')).suggestions;
		} catch {
			return null;
		}
	}

	// Plain `let`, not $state — this guard is bookkeeping, and making it
	// reactive would feed the effect its own writes.
	let peerNamePoolsFetched = 0;
	$effect(() => {
		if (total <= 0 || peerNamePoolsFetched >= total) return;
		// Top up only the slots that lack a pool, so a later peer_count bump
		// can't wipe the pools (and highlighted picks) of existing slots.
		const have = peerNamePoolsFetched;
		peerNamePoolsFetched = total;
		if (have === 0) peerNameSuggLoading = true;
		// Fire and forget: fetchPeerNamePool turns a failure into null, so this cannot reject.
		void Promise.all(Array.from({ length: total - have }, () => fetchPeerNamePool()))
			.then((pools) => {
				peerNameSuggestions = [...peerNameSuggestions.slice(0, have), ...pools.map((p) => p ?? [])];
			})
			.finally(() => {
				peerNameSuggLoading = false;
			});
	});

	async function rerollPeerName(i: number) {
		peerNameRerolling = i;
		try {
			// Keep the slot's existing pool if the refetch fails — an empty
			// array would collapse its example row and lose the reroll button.
			const pool = await fetchPeerNamePool();
			if (pool) peerNameSuggestions[i] = pool;
		} finally {
			peerNameRerolling = null;
		}
	}

	async function submitPeers() {
		if (peersBusy) return;
		const names = peerNames.map((n) => n.trim());
		const blank = names.indexOf('');
		if (blank >= 0) {
			peersError = `Name peer ${blank + 1} before continuing.`;
			return;
		}
		peersBusy = true;
		peersError = '';
		const sent = typed.sending();
		try {
			const res = await finalizeIntroductionsPeers(plan.id, names);
			sent();
			ctx.onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			peersError = e instanceof Error ? e.message : 'Could not finalize peers.';
			if (isRefusal(e)) onPlansChanged();
		} finally {
			peersBusy = false;
		}
	}
</script>

<div class="mi-naming">
	<p class="ft-prompt">
		Name each of the {scene.miPeerCountTarget}
		{scene.miPeerCountTarget === 1 ? 'peer' : 'peers'} you're introducing. Once you finalize, the dice will roll — you'll
		describe whoever actually turns up.
	</p>
	{#if peersError}<ErrorText message={peersError} variant="panel" />{/if}
	{#each peerNames as _, i (i)}
		<div class="form-label">
			<span>Peer {i + 1}:</span>
			<SuggestionPicker
				suggestions={peerNameSuggestions[i] ?? []}
				bind:value={() => peerNames[i], (v) => setPeerName(i, v)}
				loading={peerNameSuggLoading}
				placeholder="Name, title, role…"
				maxlength={TEXT_LIMITS.NAME}
				onReroll={() => rerollPeerName(i)}
				rerolling={peerNameRerolling === i}
				disabled={peersBusy}
			/>
		</div>
	{/each}
	<div class="form-actions">
		<button class="action-btn primary" onclick={submitPeers} disabled={peersBusy}>
			{peersBusy ? '…' : 'Name peers & roll'}
		</button>
	</div>
</div>

<style>
	/* The naming form is one step: a column of groups with the step's gap between them. */
	.mi-naming {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
