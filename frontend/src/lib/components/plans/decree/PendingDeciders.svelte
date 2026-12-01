<!-- Decree/PendingDeciders.svelte
  What a player who is not deciding sees while the council forms: whether they declined or
  were seated for free, and each pending decider's picker, greyed out and inert, in the
  third person: the same cards that player picks from, their own un-leveraged assets,
  which every client holds. A player who still owes the decision has the live picker
  (JoinCouncil) and is shown no one else's. The explanation is said once, under the first.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import CardPicker from '../CardPicker.svelte';
	import { playerName, ownerUnleveragedAssets } from '../shared';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let { ctx, scene }: { ctx: PlanContext; scene: DecreeScene } = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
</script>

{#if scene.amDeclined}
	<p class="choices-note muted">
		You declined to join the council.
	</p>
{:else if !scene.amMember && currentPlayerID != null}
	<p class="choices-note muted">
		The Monarch and members with higher power than the decree proposer
		are already seated.
	</p>
{/if}

{#each scene.pendingDeciderIDs as pid, i (pid)}
	{@const who = playerName(players, pid)}
	<div class="plan-form">
		<div class="decree-title-block">
			<p class="choices-header"><PlayerName {players} id={pid} /> may join</p>
			{#if i === 0}
				<p class="ft-prompt">
					They may leverage one of their assets to join the debate, or decline. It
					becomes a die they can use in the roll, to help or to interfere.
				</p>
			{/if}
		</div>
		<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
			<CardPicker
				label="Their un-leveraged assets"
				items={ownerUnleveragedAssets(assets, pid)}
				{players}
				emptyMessage="{who} has no un-leveraged assets to offer, so can only decline."
				selected={null}
				readOnly
			/>
		</fieldset>
	</div>
{/each}
