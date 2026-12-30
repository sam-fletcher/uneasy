<!--
	MessageEdit.svelte — the field a message's words become while you edit it, with Cancel and Save.
	The edit itself is lib/chat/chatEditState's; this draws it.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import type { Asset, Player, Scene, ScenePeerView } from '#lib/api/index.js';
	import type { ChatEdit } from '#lib/chat/chatEditState.svelte.js';
	import ComposerField from '#lib/components/chat/ComposerField.svelte';
	import VoiceToggle from '#lib/components/chat/VoiceToggle.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	interface Props {
		edit: ChatEdit;
		/** Who the message was spoken as: an edit can't change it. */
		speakingAsAssetID: number | null;
		currentPlayerID: number | null;
		players: Player[];
		assets: Asset[];
		/** The scene the message was written in, if that is the one running. */
		scene: Scene | null;
		scenePeers: ScenePeerView[];
		recentIDs: number[];
	}

	const { edit, speakingAsAssetID, currentPlayerID, players, assets, scene, scenePeers, recentIDs }: Props = $props();

	const ed = $derived(edit.editing!);
</script>

<div class="msg-edit" role="group" aria-label="Editing your message">
	<div class="edit-head">
		<span class="edit-label">Editing</span>
		{#if ed.hasVoice}
			<VoiceToggle bind:voice={ed.voice} />
		{/if}
	</div>
	<div class="edit-field">
		<ComposerField
			bind:this={edit.getField, edit.setField}
			{recentIDs}
			bind:value={ed.body}
			bind:picks={ed.picks}
			affix={edit.affix}
			{speakingAsAssetID}
			{currentPlayerID}
			{players}
			{assets}
			{scene}
			{scenePeers}
			menuID="mention-menu-edit"
			label="Edit your message"
			onkey={edit.onKey}
		/>
	</div>
	{#if ed.error}<ErrorText message={ed.error} extra="error" />{/if}
	<div class="edit-actions">
		<button type="button" class="action-btn secondary" onclick={edit.cancel}>Cancel</button>
		<button
			type="button"
			class="action-btn primary"
			aria-busy={ed.saving ? 'true' : 'false'}
			disabled={ed.saving || !ed.body.trim()}
			onclick={edit.save}
		>
			Save
		</button>
	</div>
</div>

<style>
	/* Editing in place: the words become a field on the message itself. It is the
	   message box's own field (chat/ComposerField), so it looks and behaves as the
	   box does; "Editing" says what it is, and Cancel (the secondary look) and Save
	   (the main one) end it. */
	.msg-edit {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding-top: var(--space-1);
	}
	.edit-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.edit-label {
		font-size: var(--text-label);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-secondary);
	}
	.edit-field {
		display: flex;
	}
	.edit-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	.edit-actions .action-btn {
		align-self: auto;
	}
	.edit-actions .action-btn[aria-busy='true'] {
		opacity: 0.6;
	}
</style>
