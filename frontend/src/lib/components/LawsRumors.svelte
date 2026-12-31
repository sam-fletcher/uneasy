<!-- LawsRumors.svelte
  The Public Record's Laws and Rumors lists. These are long-form narrative
  records written by players (Propose Decree → laws; Spread Rumors and Host
  Festivity → rumors). Everyone at the table can read them.

  Editing (owner, 2026-12-25: RULINGS, Turns, scenes and the record): only
  whoever typed a law, a rumor or a truth may edit it, until the next row
  begins. The Shake-Up counts as a row of its own, and nothing is edited once the
  game has ended. The server says which entries those are (`editable`,
  lib/record/recordEditable); nothing on an entry does. A law's text and addendum may
  have two typers, so its form holds only the parts this player may change, the
  other drawn as plain text in its place. An editor already open when the row
  ends stays, with its words, and shows the server's refusal under them, for as
  long as this list stays mounted: opening Events closes it. Its saved draft is
  left where it is: nothing reads it without the Edit button, and age drops it.

  An entry is plain text between lines, not a card: boxes are for controls, and
  these entries are only read. The one control is the Edit button on your own.

  Each entry carries a byline, so where it came from and on which row is legible at
  a glance (DECISIONS, Screen anatomy, "Who, when and editing on the record"), and
  every name in one comes with its player's shape:
    - Law:   "Proposed by" the origin plan's preparer, "Signed by" the
             signatory (often a different, higher-power player).
    - Rumor: "Spread by" the source player, or "Unknown" (the unknown-player
             grey, upright, no shape: a player you can't see) when the spreader
             hid themselves (Spread Rumors, hide-source).
             An "About" line above it names the asset the rumor is about, with
             the shape of whoever owns that asset.
    - Truth: "Learned by" (Seek Answers) or "Caused by" (Spread Propaganda) the
             origin plan's preparer, never whoever typed the words.
  The row ends the LAST byline: "on Row 6", or "in the Prologue" where there is no
  origin plan. While the origin plan isn't on this page yet, no name or row taken
  from it is shown, and both appear when it arrives. A treaty's row comes with the
  treaty, not from a plan.

  Treaties (a group of their own below the laws, shown only when the table has
  one): the peace terms every active participant of a war agreed to. Peace terms
  are kept, not enacted, so a treaty must never read as a law a decree could
  amend; it is never edited, because everyone agreed to those words and no
  one player may change them. Its byline names the war and everyone who agreed,
  each with their shape, then the row the war ended on (not the origin plan's, which
  is when it began; none where the server didn't say). It comes from the server worked out from the accepted
  peace proposal, and counts toward the Laws tab's "new" dot like a law does.

  Truths (a group of their own below the rumors, shown only when the table has
  one): what a Seek Answers preparer learned before the roll, declared truths and
  truthful answers (owner's ruling, 2026-12-13), and Spread Propaganda's changes to
  society (owner, 2026-12-25). A rumor can be disputed by another; a truth can't be
  contradicted at all, so it must never read as hearsay: the group's "Truths"
  sub-heading says which they are, and no entry repeats it. An answer is shown as
  its question and its answer. The byline's words, learned and caused, treat the
  fact as real rather than as somebody's claim. A truth is edited as a rumor is,
  an answer's question excepted, and keeps its place. They count toward the Rumors
  tab's "new" dot like a rumor does.

  Each list starts with its heading and the "?" that opens Help at its Public Record tab
  (RecordHeading, the same on all three tabs), the list's total beside it: "Laws 2". The
  treaties and the truths are headed "Treaties" and "Truths", gold sub-headings with their own total
  beside them, as the tab headings have (owner, 2026-12-15, at PR 502's review: a truth could look like
  a part of Rumors, and must never read as hearsay). An
  EMPTY list says "No laws yet." and then what laws are (lawsRumorsWords.ts); the words about
  rumors stay with "No rumors yet.", clear of the truths' own heading, since a truth must never
  read as hearsay (DECISIONS, Screen anatomy, "Laws and rumors explained").

  A blue "new" dot starts an entry you haven't seen. The server keeps, per player
  and per list, the highest revision seen, and an edit draws a new revision, so an
  edit counts as new (lib/record/lawsRumorsSeen). The table page reports a list as seen
  the moment it is on screen, and the marker it holds moves as it does, so this
  component keeps the marker as it was when the list OPENED and draws dots from
  that: an entry keeps its dot for as long as you are reading the list. Leaving the list and coming
  back opens it again against the newer marker. Your own edit through this
  component isn't new to you either way.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/subHeading.css';
	import { untrack } from 'svelte';
	import {
		updateLaw,
		updateRumor,
		updateTruth,
		type Asset,
		type Law,
		type Rumor,
		type Treaty,
		type Truth,
		type Plan,
		type Player,
	} from '#lib/api/index.js';
	import { isNewEntry } from '#lib/record/lawsRumorsSeen.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import NewDot from '#lib/components/shared/NewDot.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import WarName from '#lib/components/plans/war/WarName.svelte';
	import { sendingAll, useSavedText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import RecordHeading from '#lib/components/RecordHeading.svelte';
	import { LAW_WORDS, RUMOR_WORDS } from '#lib/record/lawsRumorsWords.js';
	import { NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';

	interface Props {
		/** Which list the pane is showing. */
		kind: 'laws' | 'rumors';
		laws: Law[];
		/** Agreed peace terms, listed below the laws. */
		treaties?: Treaty[];
		rumors: Rumor[];
		/** Seek Answers' and Spread Propaganda's truths, listed below the rumors. */
		truths?: Truth[];
		plans: Plan[];
		players: Player[];
		playerNames: Map<number, string>;
		/** Every asset, for a rumor's "About" line. */
		assets?: Asset[];
		/** The viewer's seen marker for each list (null until the table has loaded
		 *  it). The dots are drawn from it as it was when the list opened. */
		seenLaws?: number | null;
		seenRumors?: number | null;
		/** What the viewer may edit now; the entries that have an Edit button. */
		editable?: RecordEditable;
	}

	const {
		kind,
		laws,
		treaties = [],
		rumors,
		truths = [],
		plans,
		players,
		playerNames,
		assets = [],
		seenLaws = null,
		seenRumors = null,
		editable = NOTHING_EDITABLE,
	}: Props = $props();

	const markerOf = (k: 'laws' | 'rumors') => (k === 'laws' ? seenLaws : seenRumors);

	// ── "New", against the marker as it was when this list opened ──────────────
	// `dotsFrom` is taken once per opening of a list: from the prop when the
	// component first renders (the server has not yet been told it is seen), again
	// when the pane switches between Laws and Rumors, and, if the marker hadn't
	// loaded yet, as soon as it does. It never follows the prop afterwards. An
	// $effect.pre so a switch never paints one list against the other's marker.
	let dotsFrom = $state<number | null>(untrack(() => markerOf(kind)));
	let shownKind: 'laws' | 'rumors' = untrack(() => kind);
	$effect.pre(() => {
		const marker = markerOf(kind);
		untrack(() => {
			if (kind !== shownKind) {
				shownKind = kind;
				dotsFrom = marker;
			} else if (dotsFrom == null) {
				dotsFrom = marker;
			}
		});
	});

	// The revisions this viewer wrote through the Edit button. An edit draws a new
	// revision, which would read as new to the person who just wrote it.
	let ownEdits = $state<Record<string, number>>({});
	const isNew = (key: string, entry: { rev: number }) =>
		dotsFrom != null && isNewEntry(entry, dotsFrom) && ownEdits[key] !== entry.rev;

	// ── Who, and what about ───────────────────────────────────────────────────
	function playerName(id: number | null | undefined): string {
		if (id == null) return '?';
		return playerNames.get(id) ?? '?';
	}
	const playerOf = (id: number | null | undefined) =>
		id == null ? null : (players.find((pl) => pl.id === id) ?? null);

	function preparerOf(planID: number | null | undefined): number | null {
		if (planID == null) return null;
		return plans.find((p) => p.id === planID)?.preparer_id ?? null;
	}

	// ── Which row ─────────────────────────────────────────────────────────────
	const onRow = (row: number | null | undefined) => (row == null ? null : `on Row ${row}`);

	/** What ends a law's or rumor's last byline. With no origin plan it was written
	 *  in the Prologue; with one that isn't on this page yet, null. */
	function whenOf(planID: number | null | undefined): string | null {
		if (planID == null) return 'in the Prologue';
		return onRow(plans.find((p) => p.id === planID)?.row_number);
	}

	/** A truth's byline: whose plan it came of, never whoever typed it. Null while
	 *  that plan isn't on this page. */
	const TRUTH_LABELS: Partial<Record<Plan['plan_type'], string>> = {
		seek_answers: 'Learned by',
		spread_propaganda: 'Caused by',
	};
	function truthBylineOf(truth: Truth) {
		const plan = plans.find((p) => p.id === truth.origin_plan_id);
		const label = plan && TRUTH_LABELS[plan.plan_type];
		return plan && label ? { label, who: plan.preparer_id, when: onRow(plan.row_number) } : null;
	}

	/** The asset a rumor is about and who owns it now, or null when the rumor
	 *  names none (or the asset isn't on this client). */
	function aboutOf(rumor: Rumor): { id: number; name: string; owner: Player | null } | null {
		if (rumor.target_asset_id == null) return null;
		const asset = assets.find((a) => a.id === rumor.target_asset_id);
		if (!asset) return null;
		return { id: asset.id, name: asset.name, owner: playerOf(asset.owner_id) };
	}

	/** The war a treaty ended, as the plan that declared it. Null if that plan
	 *  isn't on this client (the treaty then names no war rather than guessing). */
	const warPlanOf = (t: Treaty) => plans.find((p) => p.id === t.origin_plan_id) ?? null;

	// ── Editing ───────────────────────────────────────────────────────────────
	// The entry open in the editor, one at a time, and the parts its form was
	// opened with: they are kept here because the form stays as it is after the row
	// that allowed it has ended.
	type Editing = { kind: 'law' | 'rumor' | 'truth'; id: number; text: boolean; addendum: boolean };
	let editing = $state<Editing | null>(null);
	const isEditing = (kind: Editing['kind'], id: number) => editing?.kind === kind && editing.id === id;

	// What is in the edit fields, saved per entry (lib/savedText). Untouched, they follow the entry.
	const scopeOf = (part: 'text' | 'addendum') =>
		editing?.[part] ? `game:${editing.kind}:${editing.id}:${part}` : null;
	function editedEntry(): { text: string; addendum?: string | null } | undefined {
		if (!editing) return undefined;
		const { kind, id } = editing;
		const list: { id: number; text: string; addendum?: string | null }[] =
			kind === 'law' ? laws : kind === 'rumor' ? rumors : truths;
		return list.find((e) => e.id === id);
	}
	const draftText = useSavedText(
		() => scopeOf('text'),
		() => editedEntry()?.text ?? '',
	);
	const draftAddendum = useSavedText(
		() => scopeOf('addendum'),
		() => editedEntry()?.addendum ?? '',
	);
	let saving = $state(false);
	let errorMsg = $state('');

	// An editor opened afresh reads what was saved again, so words written against wording
	// that has changed since are not offered back.
	function startEdit(kind: Editing['kind'], id: number, text = true, addendum = false) {
		if (!isEditing(kind, id)) {
			draftText.reset();
			draftAddendum.reset();
		}
		editing = { kind, id, text, addendum };
		errorMsg = '';
	}
	function closeEdit() {
		editing = null;
		errorMsg = '';
	}
	/** Cancel throws the words away; a save has already sent them. */
	function cancelEdit() {
		draftText.clear();
		draftAddendum.clear();
		closeEdit();
	}

	const canSave = () => !editing?.text || draftText.value.trim() !== '';

	async function save() {
		const open = editing;
		if (!open || saving || !canSave()) return;
		saving = true;
		errorMsg = '';
		try {
			const sent = sendingAll(draftText, draftAddendum);
			const text = draftText.value.trim();
			let rev: number;
			if (open.kind === 'law') {
				// Only the parts the form holds: the other is its own typer's to change.
				const { law } = await updateLaw(open.id, {
					...(open.text ? { text } : {}),
					...(open.addendum ? { addendum: draftAddendum.value.trim() } : {}),
				});
				rev = law.rev;
			} else if (open.kind === 'rumor') {
				rev = (await updateRumor(open.id, text)).rumor.rev;
			} else {
				rev = (await updateTruth(open.id, text)).truth.rev;
			}
			sent();
			ownEdits[`${open.kind}:${open.id}`] = rev;
			closeEdit();
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Could not save.';
		} finally {
			saving = false;
		}
	}
</script>

<!-- A name in a byline: the player's shape and then the name in their colour
     (<PlayerName label>). A hidden source has neither: "Unknown" in the
     unknown-player grey, upright, which is how the component draws a player it
     can't resolve (a player you can't see, or can't find). -->
{#snippet byline(label: string, who: Player | null, name: string, when: string | null, hidden = false)}
	<span class="lr-byline">
		<span class="lr-byline-label">{label}</span>
		{#if hidden}
			<PlayerName player={null} name="Unknown" />
		{:else}
			<PlayerName player={who} {name} label />
		{/if}
		{#if when}<span class="lr-byline-label">{when}</span>{/if}
	</span>
{/snippet}

{#snippet editButton(onclick: () => void)}
	<button class="action-btn secondary lr-edit" {onclick}>Edit</button>
{/snippet}

{#snippet editText(label: string)}
	<textarea rows={3} bind:value={draftText.value} class="lr-field" maxlength={TEXT_LIMITS.LONG_TEXT} aria-label={label}
	></textarea>
{/snippet}

<!-- One "Laws, rumors and tones" link to a form: under the rumor or truth, or under a
     law's last field, since the words and their addendum are one law. -->
{#snippet lawForm(law: Law)}
	{#if !editing?.text}
		<div class="lr-body"><p class="lr-text">{law.text}</p></div>
	{:else if editing.addendum}
		{@render editText('Law text')}
	{:else}
		<RecordField>{@render editText('Law text')}</RecordField>
		{#if law.addendum}<p class="lr-addendum">…{law.addendum}</p>{/if}
	{/if}
	{#if editing?.addendum}
		<RecordField>
			<input
				type="text"
				bind:value={draftAddendum.value}
				class="lr-field"
				placeholder="Addendum (but/and …)"
				aria-label="Addendum"
				maxlength={TEXT_LIMITS.LONG_TEXT}
			/>
		</RecordField>
	{/if}
	{@render formFoot()}
{/snippet}

{#snippet textForm(label: string)}
	<RecordField>{@render editText(label)}</RecordField>
	{@render formFoot()}
{/snippet}

{#snippet formFoot()}
	<!-- In the form, not at the head of the list, which can be a screen away. -->
	{#if errorMsg}<ErrorText message={errorMsg} />{/if}
	<div class="lr-row">
		<button class="action-btn primary" onclick={save} disabled={saving || !canSave()}>
			{saving ? '…' : 'Save'}
		</button>
		<button class="action-btn secondary" onclick={cancelEdit} disabled={saving}>Cancel</button>
	</div>
{/snippet}

<aside class="laws-rumors">
	{#if kind === 'laws'}
		<section class="lr-section" aria-label="Laws">
			{#if laws.length === 0}
				<RecordHeading title="Laws" />
				<p class="muted-text lr-empty">No laws yet.</p>
				<p class="muted-text lr-words">{LAW_WORDS}</p>
			{:else}
				<RecordHeading title="Laws" count={laws.length} />
				<ul class="lr-list">
					{#each laws as law (law.id)}
						{const proposerID = $derived(preparerOf(law.origin_plan_id))}
						{const when = $derived(whenOf(law.origin_plan_id))}
						<li class="lr-item">
							{#if isEditing('law', law.id)}
								{@render lawForm(law)}
							{:else}
								<div class="lr-body">
									<p class="lr-text">{law.text}</p>
									{#if isNew(`law:${law.id}`, law)}<span class="lr-dot"><NewDot /></span>{/if}
								</div>
								{#if law.addendum}<p class="lr-addendum">…{law.addendum}</p>{/if}
								<div class="lr-bylines">
									{#if proposerID != null}
										<!-- The row ends the last byline: this one only when nobody signed. -->
										{@render byline(
											'Proposed by',
											playerOf(proposerID),
											playerName(proposerID),
											law.signatory_id == null ? when : null,
										)}
									{/if}
									{#if law.signatory_id != null}
										{@render byline('Signed by', playerOf(law.signatory_id), playerName(law.signatory_id), when)}
									{/if}
									{#if editable.law_texts.includes(law.id) || editable.law_addenda.includes(law.id)}
										{@render editButton(() =>
											startEdit(
												'law',
												law.id,
												editable.law_texts.includes(law.id),
												editable.law_addenda.includes(law.id),
											),
										)}
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
		{#if treaties.length > 0}
			<!-- A group of its own, so a treaty never reads as a law. Plain entries, as
			     laws are, and no Edit button: everyone agreed to these words. -->
			<section class="lr-section" aria-label="Treaties">
				<div class="lr-group">
					<h4 class="sub-heading">Treaties</h4>
					<span class="lr-group-count">{treaties.length}</span>
				</div>
				<ul class="lr-list">
					{#each treaties as treaty (treaty.id)}
						{const warPlan = $derived(warPlanOf(treaty))}
						{const endedOn = $derived(onRow(treaty.ended_at_row))}
						<li class="lr-item">
							<div class="lr-body">
								<p class="lr-text">{treaty.terms}</p>
								{#if dotsFrom != null && isNewEntry(treaty, dotsFrom)}<span class="lr-dot"><NewDot /></span>{/if}
							</div>
							<div class="lr-bylines">
								{#if warPlan}
									<div class="lr-byline">
										<span class="lr-byline-label">Ending</span>
										<WarName plan={warPlan} {players} />
									</div>
								{/if}
								<div class="lr-byline lr-byline-wrap">
									<span class="lr-byline-label">Agreed by</span>
									<span class="lr-names">
										{#each treaty.agreed_by as id, i (id)}
											<!-- The row stays with the last name, so it can't wrap away from it alone. -->
											<span class="lr-byline">
												<PlayerName player={playerOf(id)} name={playerName(id)} label />
												{#if endedOn && i === treaty.agreed_by.length - 1}
													<span class="lr-byline-label">{endedOn}</span>
												{/if}
											</span>
										{/each}
									</span>
								</div>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{:else}
		<section class="lr-section" aria-label="Rumors">
			{#if rumors.length === 0}
				<RecordHeading title="Rumors" />
				<p class="muted-text lr-empty">No rumors yet.</p>
				<p class="muted-text lr-words">{RUMOR_WORDS}</p>
			{:else}
				<RecordHeading title="Rumors" count={rumors.length} />
				<ul class="lr-list">
					{#each rumors as rumor (rumor.id)}
						{const hidden = $derived(rumor.source_player_id == null)}
						{const about = $derived(aboutOf(rumor))}
						<li class="lr-item">
							{#if isEditing('rumor', rumor.id)}
								{@render textForm('Rumor text')}
							{:else}
								{#if about}
									<div class="lr-about">
										<span>About</span>
										<!-- The owner's shape leads the asset's name, 4px apart; the row's own gap
										     (8px) spaces "About" from the pair. -->
										<span class="lr-about-who">
											{#if about.owner}
												<PlayerShape player={about.owner} label="{playerName(about.owner.id)}’s" />
											{/if}
											<span class="lr-about-name"><AssetName name={about.name} id={about.id} /></span>
										</span>
									</div>
								{/if}
								<div class="lr-body">
									<p class="lr-text">{rumor.text}</p>
									{#if isNew(`rumor:${rumor.id}`, rumor)}<span class="lr-dot"><NewDot /></span>{/if}
								</div>
								<div class="lr-bylines">
									{@render byline(
										'Spread by',
										playerOf(rumor.source_player_id),
										playerName(rumor.source_player_id),
										whenOf(rumor.origin_plan_id),
										hidden,
									)}
									{#if editable.rumors.includes(rumor.id)}
										{@render editButton(() => startEdit('rumor', rumor.id))}
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
		{#if truths.length > 0}
			<!-- A group of its own, so a truth never reads as hearsay; its heading is the
			     only mark. Plain entries. -->
			<section class="lr-section" aria-label="Truths">
				<div class="lr-group">
					<h4 class="sub-heading">Truths</h4>
					<span class="lr-group-count">{truths.length}</span>
				</div>
				<ul class="lr-list">
					{#each truths as truth (truth.id)}
						{const by = $derived(truthBylineOf(truth))}
						{const mine = $derived(editable.truths.includes(truth.id))}
						{const open = $derived(isEditing('truth', truth.id))}
						<li class={['lr-item', { 'lr-bare': by == null && !mine && !open }]}>
							{#if open}
								<!-- The question was asked by someone else and isn't edited. -->
								{#if truth.question}<div class="lr-body"><p class="lr-text lr-question">{truth.question}</p></div>{/if}
								{@render textForm('Truth text')}
							{:else}
								<div class="lr-body">
									<p class="lr-text">
										{#if truth.question}<span class="lr-question">{truth.question}</span>{' — '}{/if}{truth.text}
									</p>
									{#if isNew(`truth:${truth.id}`, truth)}<span class="lr-dot"><NewDot /></span>{/if}
								</div>
								{#if by || mine}
									<div class="lr-bylines">
										{#if by}{@render byline(by.label, playerOf(by.who), playerName(by.who), by.when)}{/if}
										{#if mine}{@render editButton(() => startEdit('truth', truth.id))}{/if}
									</div>
								{/if}
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</aside>

<style>
	.laws-rumors {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		/* No side padding: the page's scroller (.record-list) pads the list by the
		   screen gutter, the same edge as the Events list. */
	}
	.lr-empty {
		padding: var(--space-1) 0 0;
	}
	/* What the list is for, under "No laws yet." */
	.lr-words {
		margin: var(--space-2) 0 0;
	}

	/* The treaties' and the truths' own heading: the sub-heading recipe, then the group's total beside it,
	   as RecordHeading draws the laws' and rumors' ("Truths 2"): a plain number in the secondary colour
	   at the label size (12px, so it is no bigger than the heading it sits beside), on the heading's
	   baseline, and outside the h4 so it takes none of the recipe's gold or letter-spacing. No "?".
	   Above it, room enough to read as a group apart from the last entry of the list over it. */
	.lr-group {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		padding-top: var(--space-3);
	}
	.lr-group-count {
		font-size: var(--text-label);
		color: var(--color-text-secondary);
	}
	.lr-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	/* Plain entries separated by hairlines: no card, no tint. */
	.lr-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3) 0 var(--space-1);
		border-bottom: 1px solid var(--color-border);
	}

	/* "About [shape] Lady Merrow": small, so the rumor's own words lead. */
	.lr-about {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	/* The owner's shape and the asset's name it leads: 4px apart (--space-1). */
	.lr-about-who {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}
	.lr-about-name {
		color: var(--color-text-secondary);
	}

	/* A new entry's dot sits at the END of its text, at the right of the first
	   line, never before it (owner, 2026-12-05, board SX3-02): covered up, no
	   entry's text has moved, and every entry's words start in one column. */
	.lr-body {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	.lr-dot {
		display: flex;
		align-items: center;
		flex: none;
		height: 1lh;
	}
	.lr-text {
		flex: 1;
		margin: 0;
		min-width: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: var(--font-serif);
		line-height: 1.5;
	}
	.lr-addendum {
		margin: 0;
		font-family: var(--font-serif);
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}

	/* With no byline row under it (its plan isn't here yet), a truth pads its own foot. */
	.lr-bare {
		padding-bottom: var(--space-3);
	}
	.lr-question {
		color: var(--color-text-secondary);
	}

	/* Bylines, then the Edit button at the far end. The row is at least a tap
	   tall, so an entry with no button keeps the same rhythm as one with. */
	.lr-bylines {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
		min-height: var(--size-tap);
		font-size: var(--text-small);
	}
	/* The label, the name and the row never break inside themselves; where a long
	   name leaves no room, the row drops under as one piece. */
	.lr-byline {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-2);
		white-space: nowrap;
	}
	.lr-byline-label {
		color: var(--color-text-faint);
	}
	/* A byline that can run long (every player who agreed to a treaty) wraps
	   rather than pushing the page sideways at 375px. */
	.lr-byline-wrap {
		flex-wrap: wrap;
		white-space: normal;
	}
	.lr-names {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
	}

	/* A bordered 44px button (the house secondary), pushed to the end. It is a
	   little smaller in type than the body so it doesn't outweigh the byline. */
	.lr-edit {
		align-self: center;
		margin-left: auto;
		font-size: var(--text-small);
	}

	/* Editing in place. Body text size on every input, so iPhone Safari doesn't
	   zoom the page when one is focused. */
	.lr-field {
		box-sizing: border-box;
		width: 100%;
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		font: inherit;
		font-size: var(--text-body);
	}
	.lr-field:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.lr-row {
		display: flex;
		gap: var(--space-2);
	}
</style>
