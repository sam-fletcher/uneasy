<!-- Introductions/NamePeers.svelte
  Pre-roll: the preparer names each of the peers they are introducing; the dice roll only
  once every one is named. peerNames is sized to peer_count; entries that correspond to
  already-recorded drafts are filled with the draft's name so the preparer can resume
  after a refresh. Mounted for as long as the naming window is open and the viewer is the
  preparer.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import {
		createIntroductionsPeer, finalizeIntroductionsPeers, getAssetSuggestions, type Plan,
	} from '#lib/api/index.js';
	import SuggestionPicker from '../../SuggestionPicker.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';

	let { ctx, plan, scene }: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Deliberately its own derived values and not the scene: the effects below must
	// re-run when these change, and not when some other part of the table does (a new
	// scene object is built on every change anywhere at the table).
	const total = $derived(scene.miPeerCountTarget);
	const namedJSON = $derived(JSON.stringify(scene.drafts.map(d => d.name)));
	const draftCount = $derived(scene.drafts.length);

	let peerNames = $state<string[]>([]);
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
			.then(pools => {
				peerNameSuggestions = [
					...peerNameSuggestions.slice(0, have),
					...pools.map(p => p ?? []),
				];
			})
			.finally(() => { peerNameSuggLoading = false; });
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

	// Resize peerNames whenever peer_count or the draft list changes.
	// Already-named slots are filled with the draft's name (so the user can see
	// them after a refresh); empty slots keep whatever's been typed so far.
	//
	// The carry-over read of peerNames is untracked: an effect that both reads
	// and writes the same state re-triggers itself, and Svelte aborts the flush
	// — which strands every other pending update in the component (it was the
	// suggestion pickers stuck on "Loading suggestions…").
	$effect(() => {
		const count = total;
		const named: string[] = JSON.parse(namedJSON);
		untrack(() => {
			const next: string[] = [];
			for (let i = 0; i < count; i++) {
				next.push(named[i] ?? peerNames[i] ?? '');
			}
			peerNames = next;
		});
	});

	async function submitPeers() {
		if (peersBusy) return;
		const startIdx = draftCount;
		for (let i = startIdx; i < total; i++) {
			const name = (peerNames[i] ?? '').trim();
			if (!name) {
				peersError = `Name peer ${i + 1} before continuing.`;
				return;
			}
		}
		peersBusy = true; peersError = '';
		try {
			for (let i = startIdx; i < total; i++) {
				await createIntroductionsPeer(plan.id, { name: peerNames[i].trim() });
			}
			await finalizeIntroductionsPeers(plan.id);
			onPlansChanged();
		} catch (e) {
			peersError = e instanceof Error ? e.message : 'Could not finalize peers.';
		} finally { peersBusy = false; }
	}
</script>

<div class="mi-naming">
	<p class="ft-prompt">
		Name each of the {scene.miPeerCountTarget}
		{scene.miPeerCountTarget === 1 ? 'peer' : 'peers'} you're introducing.
		Once you finalize, the dice will roll — you'll describe whoever
		actually turns up.
	</p>
	{#if peersError}<ErrorText message={peersError} variant="panel" />{/if}
	{#each peerNames as _, i (i)}
		{@const locked = scene.drafts[i] != null}
		<div class="form-label">
			<span>Peer {i + 1}:</span>
			{#if locked}
				<input
					type="text"
					class="form-input"
					bind:value={peerNames[i]}
					disabled
				/>
			{:else}
				<SuggestionPicker
					suggestions={peerNameSuggestions[i] ?? []}
					bind:value={peerNames[i]}
					loading={peerNameSuggLoading}
					placeholder="Name, title, role…"
					maxlength={TEXT_LIMITS.NAME}
					onReroll={() => rerollPeerName(i)}
					rerolling={peerNameRerolling === i}
					disabled={peersBusy}
				/>
			{/if}
		</div>
	{/each}
	<div class="form-actions">
		<button class="action-btn primary" onclick={submitPeers} disabled={peersBusy}>
			{peersBusy ? '…' : (draftCount > 0 ? 'Resume & roll' : 'Name peers & roll')}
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
