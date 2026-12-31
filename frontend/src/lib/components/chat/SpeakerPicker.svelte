<!--
	SpeakerPicker.svelte — "Speaking as": the control above the message box, its list (CLAIM AND SPEAK AS
	included), and Says | Does while you speak as a peer. Who may speak, who does and what a choice
	changes are lib/chat/chatBoxState's.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import type { ChatBox } from '#lib/chat/chatBoxState.svelte.js';
	import { playerByID } from '#lib/chat/chatText.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import VoiceToggle from '#lib/components/chat/VoiceToggle.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';

	interface Props {
		box: ChatBox;
		players: Player[];
		currentPlayerID: number | null;
		/** Whether the list is open. The panel opens it when the page asks to claim. */
		open: boolean;
	}

	let { box, players, currentPlayerID, open = $bindable() }: Props = $props();

	const selectedPersona = $derived(box.selectedPersona);
	let personaBtn = $state<HTMLButtonElement | null>(null);

	// The list closes the way any popup does: choosing an option (below), Escape,
	// or a tap anywhere outside the control and its list. Escape hands focus back
	// to the control so a keyboard user keeps their place; that button is not the
	// message box, so it never raises the soft keyboard.
	$effect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			open = false;
			personaBtn?.focus();
		};
		const onPointer = (e: PointerEvent) => {
			if (!(e.target as Element | null)?.closest('.persona-bar')) open = false;
		};
		window.addEventListener('keydown', onKey);
		window.addEventListener('pointerdown', onPointer);
		return () => {
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('pointerdown', onPointer);
		};
	});
</script>

{#if currentPlayerID != null && (box.personae.length > 1 || box.claimable.length > 0)}
	{const selfPlayer = $derived(playerByID(players, currentPlayerID))}
	{const selfColor = $derived(playerColorByID(currentPlayerID, players))}
	<!-- Shown only when there is a choice to make: outside a scene you simply
	     speak as yourself. The name wears the speaker's full colour (the
	     owner's, for a peer), with no muting: a peer's name is in italics,
	     the way it reads everywhere else; yourself is upright. The visible
	     label is gone, so the button names itself "Speaking as …". -->
	{const personaOwner = $derived(
		selectedPersona?.kind === 'asset' ? playerByID(players, selectedPersona.ownerID) : selfPlayer,
	)}
	{const personaColor = $derived(
		selectedPersona?.kind === 'asset' ? playerColorByID(selectedPersona.ownerID, players) : selfColor,
	)}
	<div class="persona-row">
		<div class="persona-bar">
			<button
				type="button"
				class="persona-btn"
				bind:this={personaBtn}
				style:--player-color={personaColor}
				onclick={() => {
					open = !open;
				}}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-label={`Speaking as ${selectedPersona?.label ?? box.selfName}`}
			>
				<span class="persona-who">
					{#if personaOwner}<PlayerShape player={personaOwner} />{/if}
					<span class="persona-value">
						{#if selectedPersona?.kind === 'asset'}<AssetName
								name={selectedPersona.label}
							/>{:else}{selectedPersona?.label ?? box.selfName}{/if}
					</span>
				</span>
				<RowMark kind="caret" {open} />
			</button>
			{#if open}
				<ul class="persona-menu" role="listbox">
					{#each box.personae as p (p.kind === 'self' ? 'self' : p.assetID)}
						{const isSelected = $derived(
							(p.kind === 'self' && box.selectedPersonaID === 'self') ||
								(p.kind === 'asset' && box.selectedPersonaID === p.assetID),
						)}
						{const optionOwner = $derived(p.kind === 'asset' ? playerByID(players, p.ownerID) : selfPlayer)}
						<li>
							<button
								type="button"
								class="persona-option"
								class:selected={isSelected}
								style:--player-color={p.kind === 'asset' ? playerColorByID(p.ownerID, players) : selfColor}
								onclick={() => {
									box.pick(p.kind === 'self' ? 'self' : p.assetID);
									open = false;
								}}
								role="option"
								aria-selected={isSelected}
							>
								<span class="persona-who">
									{#if optionOwner}<PlayerShape player={optionOwner} />{/if}
									<span class="persona-option-name">
										{#if p.kind === 'asset'}<AssetName name={p.label} />{:else}{p.label}{/if}
									</span>
								</span>
								{#if isSelected}<span class="persona-tick"><ToneMark tone="success" /></span>{/if}
							</button>
						</li>
					{/each}
					{#if box.claimable.length > 0}
						<!-- Peers nobody plays: picking one claims them (lib/chat/chatBoxState). -->
						<li role="presentation" class="persona-part">Claim and speak as</li>
						{#each box.claimable as peer (peer.id)}
							{const owner = $derived(playerByID(players, peer.owner_id))}
							<li>
								<button
									type="button"
									class="persona-option"
									style:--player-color={playerColorByID(peer.owner_id, players)}
									onclick={() => box.claimAndSpeak(peer, () => (open = false))}
									disabled={box.claimingID != null}
									role="option"
									aria-selected="false"
								>
									<span class="persona-who">
										{#if owner}<PlayerShape player={owner} />{/if}
										<span class="persona-option-name"><AssetName name={peer.name} /></span>
									</span>
									<span class="persona-option-sub">
										{#if box.claimingID === peer.id}…{:else}<PlayerName
												player={owner ?? null}
												name={owner?.display_name ?? 'Unknown'}
											/>’s{/if}
									</span>
								</button>
							</li>
						{/each}
					{/if}
				</ul>
			{/if}
		</div>

		{#if box.speakingAsAssetID != null}
			<!-- Says | Does: how the peer's words read (owner, 2026-12-05). Only while you
			     speak as a peer; it starts on Says and stays as chosen. -->
			<VoiceToggle bind:voice={() => box.voice, box.setVoice} />
		{/if}
	</div>
{/if}

<style>
	/* ── "Speaking as" ───────────────────────────────────────────────────── */

	/* The picker, and the Says | Does toggle to its right while you speak as a peer
	   (chat/VoiceToggle). */
	.persona-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.persona-row .persona-bar {
		flex: 0 1 auto;
		min-width: 0;
	}

	.persona-bar {
		position: relative;
		align-self: flex-start;
		max-width: 100%;
	}

	/* A control: neutral border, raised fill, the button corner. Its value takes
	   the speaker's full colour, the owner's for a peer, with no muting: a peer's
	   name is in italics, the way it reads everywhere else, and yourself is upright. */
	.persona-btn {
		--persona-color: var(--player-color, var(--color-accent));
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: 100%;
		min-height: var(--size-tap);
		padding: 0 var(--space-2) 0 var(--space-3);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font: inherit;
		font-size: var(--text-small);
		cursor: pointer;
	}
	.persona-btn:hover {
		border-color: var(--color-border-control-hover);
	}
	.persona-btn:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* A persona's shape and its name, 4px apart (--space-1). In an option the pair
	   takes the row's room, so the tick and the sub-line stay at the row's gap. */
	.persona-who {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}
	.persona-option > .persona-who {
		flex: 1;
	}

	.persona-value {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--persona-color);
		text-align: left;
	}

	/* The list that opens above the control. A layer over the feed, drawn as a
	   raised surface with a control's border; only sheets cast shadows. */
	.persona-menu {
		position: absolute;
		left: 0;
		bottom: calc(100% + var(--space-1));
		min-width: 100%;
		margin: 0;
		padding: var(--space-1);
		list-style: none;
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		z-index: 60;
	}

	.persona-option {
		--persona-color: var(--player-color, var(--color-accent));
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border: none;
		border-radius: var(--radius-control);
		background: none;
		color: var(--persona-color);
		font: inherit;
		font-size: var(--text-small);
		text-align: left;
		cursor: pointer;
	}
	.persona-option:hover {
		background: var(--color-surface-2);
	}
	.persona-option:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	.persona-option-name {
		flex: 1;
		white-space: nowrap;
	}
	/* The part heading: the step sub-heading's look, 12px deep-gold capitals. */
	.persona-part {
		margin: var(--space-2) var(--space-3) var(--space-1);
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-gold);
	}
	.persona-option:disabled {
		cursor: default;
	}
	.persona-option-sub {
		font-size: var(--text-small);
	}
	/* The chosen option wears the pick's tick, in bright gold: the tick says it
	   without colour. */
	.persona-tick {
		display: flex;
		flex: none;
		color: var(--color-you);
	}
</style>
