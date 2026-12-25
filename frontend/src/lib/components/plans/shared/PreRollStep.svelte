<!-- plans/shared/PreRollStep.svelte
  The pre-roll narration step Seek Answers, Spread Propaganda and Spread Rumors
  share: the preparer says what they are about to do (the rulebook's pre-roll), the
  server posts it for the table, and only then is the roll opened.

  Why it is a step at all (design principles 1–2): the other players read this
  to decide whether to help or interfere, so it must be on the record first; and
  the preparation note was a SKETCH written rows ago, so this is where the player
  commits to what actually goes out.

  How the draft is offered back (principle 2's open tension, decided here — see the
  "worked case" there): a field whose prompt asks for the SAME thing the draft says
  starts pre-filled with it, marked as a draft; a field that asks for something the
  draft never held starts blank. Pre-filling spares a retype; the blank field and
  the "change whatever has changed" note keep the moment from being a bare "Next".

  Non-actors get nothing from this component: the open step's heading already says
  whose move it is ("Waiting on alice", "State the rumor"). The caller shows the draft
  (or the secret's placeholder) itself, since only it knows whether the draft is
  public.
-->
<script module lang="ts">
	export interface PreRollField {
		key: string;
		label: string;
		/** Left out where the label already says what to type. */
		placeholder?: string;
		/** The prep-time sketch this field starts from, when the prompt asks for the
		 *  same thing. May arrive late (a kept secret is fetched). */
		draft?: string | null;
		rows?: number;
		max: number;
		/** The words become a law, a rumor or a truth on the record, so the "Laws, rumors and
		 *  tones" link goes under the field. */
		onRecord?: boolean;
		/** Set to false to leave out the line saying the field starts from the preparation note
		 *  (the step's own prompt says so instead). */
		draftLine?: boolean;
	}
</script>

<script lang="ts">
	import '../planPanel.css';
	import { SavedJson, stringRecord, useSavedPlanText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { Player } from '#lib/api/index.js';
	import type { Snippet } from 'svelte';

	interface Props {
		/** A string, or a snippet where it names a player. */
		title: string | Snippet;
		/** The rulebook's pre-roll wording, unless the fields' labels say it between them. */
		prompt?: string | Snippet;
		fields: PreRollField[];
		/** Whether the viewer performs the step. */
		canAct: boolean;
		busy?: boolean;
		submitLabel?: string;
		/** A watcher's copy saves nothing: the step is told which it is by the context itself,
		 *  so no caller can forget to. The player it is drawn as is whose preparation note a
		 *  field starts from. */
		ctx: { copy?: boolean; players: Player[]; currentPlayerID: number | null };
		/** Where this step's text is saved after `plan:` (lib/savedText), the plan's id first. */
		step: string;
		/** `sent` forgets the saved text: call it once the server has taken it. */
		onSubmit: (values: Record<string, string>, sent: () => void) => void;
	}
	let {
		title,
		prompt,
		fields,
		canAct,
		busy = false,
		submitLabel = 'Post & open the roll',
		ctx,
		step,
		onSubmit,
	}: Props = $props();

	// What the player has typed, by field key, saved as one entry. A field they haven't
	// typed in shows its preparation sketch.
	const typed = new SavedJson(
		useSavedPlanText(
			() => ctx,
			() => step,
		),
		stringRecord,
		{},
	);
	const saved = $derived(typed.value);
	const values = $derived(
		Object.fromEntries(fields.map((f) => [f.key, saved[f.key] ?? f.draft ?? ''])) as Record<string, string>,
	);
	const typeInto = (key: string, text: string) => (typed.value = { ...saved, [key]: text });
	function submit() {
		onSubmit(values, typed.sending());
	}
	const complete = $derived(fields.every((f) => (values[f.key] ?? '').trim().length > 0));
</script>

{#if canAct}
	<div class="pre-roll plan-form">
		<p class="choices-header">
			{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}
		</p>
		{#if prompt}<p class="choices-note">
				{#if typeof prompt === 'string'}{prompt}{:else}{@render prompt()}{/if}
			</p>{/if}
		{#snippet field(f: PreRollField)}
			<label class="form-label">
				<span class="form-label-text">{f.label}</span>
				<textarea
					rows={f.rows ?? 3}
					class="form-textarea"
					maxlength={f.max}
					placeholder={f.placeholder}
					value={values[f.key] ?? ''}
					oninput={(e) => typeInto(f.key, e.currentTarget.value)}></textarea>
			</label>
		{/snippet}
		{#each fields as f (f.key)}
			{#if f.onRecord}
				<RecordField>{@render field(f)}</RecordField>
			{:else}
				{@render field(f)}
			{/if}
			{#if f.draftLine !== false && f.draft && saved[f.key] === undefined}
				<p class="choices-note muted">
					Starts from <PlayerName players={ctx.players} id={ctx.currentPlayerID} reader possessive /> preparation note, which
					was only a sketch — change whatever the last few rows have changed.
				</p>
			{/if}
		{/each}
		<p class="choices-note muted">The table reads this before anyone decides whether to help or interfere.</p>
		<button class="action-btn primary" onclick={submit} disabled={busy || !complete}>
			{busy ? '…' : submitLabel}
		</button>
	</div>
{/if}
