<!--
  PeerTrackPick.svelte — the track a peer serves on, in the peer's step on the claim sheet, and for
  a made peer how it serves (owner, 2026-12-10, the Prologue points board; DECISIONS, "Points replace
  ANY: the screens").

  A heart that a claim makes or takes is a peer, and its gainer picks the track it serves on:
  "Brother Aldric serves you in…" and three chips that finish the sentence. The pick is required
  before Claim and fixed once claimed. Under the chips, the padlock line says only the claimer sees
  it until the open round ends. A MADE peer then gets a marginalia box, which appears once a chip is
  picked because its question names the track ("How does Brother Aldric serve you in Esteem?"). It
  is required, with no suggestions and no reroll (the 39 peer lines in the pool describe a peer and
  were not written for a track): a grey placeholder per track stands in, swapped when the pick
  changes. A take adds no second marginalia, only the take's own note, which its step writes.

  It holds no state of its own: the pick and the typed text live in the claim sheet's slot, a level
  that stays mounted for the whole step (a closed step is only hidden), and this draws them.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import type { PrologueTrack } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { PEER_MARGINALIA_PLACEHOLDER, PEER_TRACKS, padlockLine, peerTrackLabel } from '#lib/prologue/peerTrack.js';

	interface Props {
		/** The peer's name: the asset a take takes, or what the claimer has typed for the new one
		 *  (empty until they have, and the sentence then says "your new peer"). */
		name: string;
		/** A made peer also writes its marginalia; a taken one does not. */
		made: boolean;
		/** The open round: when the track stops being sealed. */
		round: number;
		track: PrologueTrack | null;
		/** The made peer's marginalia (bound). A taken peer has none, so a take's picker leaves it unbound. */
		note?: string;
		disabled?: boolean;
		onPick: (track: PrologueTrack) => void;
	}

	let { name, made, round, track, note = $bindable(''), disabled = false, onPick }: Props = $props();
</script>

<div class="peer-pick">
	<span class="prompt">
		{#if name}<AssetName {name} />{:else}{made ? 'Your new peer' : 'The peer'}{/if}{' '}serves you in…
	</span>
	<div class="chip-row" role="group" aria-label="The track it serves you in">
		{#each PEER_TRACKS as t (t)}
			<Chip selected={track === t} {disabled} onclick={() => onPick(t)}>{peerTrackLabel(t)}</Chip>
		{/each}
	</div>
	<span class="hint padlock">
		<svg class="padlock-mark" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
			<rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
			<path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" stroke-width="1.3" />
		</svg>
		{padlockLine(round, made)}
	</span>
	{#if made && track}
		<label class="field">
			<span class="prompt">
				How does {#if name}<AssetName {name} />{:else}your new peer{/if}{' '}serve you in {peerTrackLabel(track)}?
			</span>
			<textarea
				rows="2"
				bind:value={note}
				placeholder={PEER_MARGINALIA_PLACEHOLDER[track]}
				{disabled}
				maxlength={TEXT_LIMITS.MARGINALIA}></textarea>
			<span class="hint">
				Adds 1 marginalia to {#if name}<AssetName {name} />{:else}your new peer{/if}.
			</span>
		</label>
	{/if}
</div>

<style>
	.peer-pick {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.prompt {
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.4;
	}
	.hint {
		font-size: var(--text-label);
		color: var(--color-text-secondary);
	}
	/* The padlock is the hint's own grey, at the hint's size. */
	.padlock {
		display: flex;
		align-items: baseline;
		gap: var(--space-1);
	}
	.padlock-mark {
		flex-shrink: 0;
		align-self: center;
	}
	textarea {
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		padding: var(--space-2);
		font-size: var(--text-body);
		font-family: inherit;
	}
</style>
