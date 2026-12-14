<!-- ClosingStage.svelte
  The prologue's closing step (game.prologue_ranking_step === 'closing';
  adr/PROLOGUE_CLOSING_STAGE_PLAN.md), whose heading is "Get ready for the Main
  Event" (drawn by the table page, so nothing here repeats it): name your main
  character, <=3p create an extra peer, then ready up. All-ready auto-advances
  to the main event.

  ORDERED BY THE DECISION (docs/style/components/prologue.md, "The Prologue"). A
  screen asks one thing, so it runs: what you need in order to decide, then the
  choice and its main button, then anything that doesn't bear on it. Here that is
  the one sentence that says what is outstanding, the checklist of things to
  settle, "I'm ready", and only then "The stage is set": the recap, an overview of
  the Main Event rather than part of getting ready. The test is whether a player
  would choose differently, or with more confidence, having read it; the recap
  fails it, so it sits under the button (it used to sit above everything).

  Nothing on this page says whose move it is or how many are ready as a roster:
  the clocks on the player chips say who isn't ready, and the heading says what is
  asked. (There is one count, in the sentence under the button, that says when the
  table moves on.)

  Built on the house checklist grammar (adr/LOBBY_AND_CHECKLIST_PLAN.md D6): a
  ChecklistRow for every item. A done item collapses to one row that shows its
  answer, and a blocker stays open with its form: these gate the Ready button and
  a hidden blocker is a stuck table.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/doneButton.css';
	import '#lib/components/shared/statusText.css';
	import { createExtraPeer, updateAsset, setClosingReady } from '#lib/api/index.js';
	import type {
		Player,
		Asset,
		Ranking,
		PrologueScore,
		PrologueSheet,
		PrologueChoice,
		PrologueClaim,
		ExtraPeer,
		ClosingReady,
		Law,
		Rumor,
	} from '#lib/api/index.js';
	import {
		findMainCharacter,
		isMcNamed,
		needsExtraPeer,
		findExtraPeer,
		unclaimedTitles,
		readyBlockedReason,
		isReady,
		notReadyPlayerIDs,
		myAtRiskCount,
		blankAssets,
	} from '#lib/prologue/closing.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import StandingsRecap from '#lib/components/shared/StandingsRecap.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import AssetCreationForm from '#lib/components/AssetCreationForm.svelte';
	import ChecklistRow from '#lib/components/shared/ChecklistRow.svelte';
	import FlagGlyph from '#lib/components/FlagGlyph.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { sendingAll, useSavedText } from '#lib/savedText.svelte.js';

	interface Props {
		gameID: string;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		closingReady: ClosingReady[];
		extraPeers: ExtraPeer[];
		sheets: PrologueSheet[];
		claims: PrologueClaim[];
		// Recap-only reference data (the standings, via StandingsRecap).
		rankings: Ranking[];
		/** What each player scored on each track: the final board's numbers and tie line. */
		scores?: PrologueScore[];
		laws?: Law[];
		rumors?: Rumor[];
		/** Tone topics the table has taken a position on — the tones row's chip. */
		tonesSetCount?: number;
		onReload: () => void;
		onResync?: () => void;
		onOpenTones?: () => void;
		/** Opens the retinue sheet — for `playerID` if given, else the current player. */
		onOpenRetinue?: (playerID?: number) => void;
		onOpenLaws?: () => void;
		onOpenRumors?: () => void;
	}

	let {
		gameID,
		players,
		assets = $bindable(),
		currentPlayerID,
		closingReady,
		extraPeers,
		sheets,
		claims,
		rankings,
		scores = [],
		laws = [],
		rumors = [],
		tonesSetCount = 0,
		onReload,
		onResync,
		onOpenTones,
		onOpenRetinue,
		onOpenLaws,
		onOpenRumors,
	}: Props = $props();

	let error = $state('');

	// ── Name your main character (hard) ──────────────────────────────────────
	const myMainCharacter = $derived(findMainCharacter(assets, currentPlayerID));
	const mcNamed = $derived(isMcNamed(myMainCharacter));

	const mcRenameDraft = useSavedText(() => `prologue:mcrename`);
	let savingMcRename = $state(false);
	async function submitMcRename() {
		const text = mcRenameDraft.value.trim();
		if (!myMainCharacter || !text || savingMcRename) return;
		savingMcRename = true;
		error = '';
		try {
			const sent = mcRenameDraft.sending();
			await updateAsset(myMainCharacter.id, { name: text });
			sent();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not rename your main character.';
		} finally {
			savingMcRename = false;
		}
	}

	// ── Create an extra peer (hard, ≤3p) ─────────────────────────────────────
	const needsPeer = $derived(needsExtraPeer(players.length));
	const myExtraPeer = $derived(findExtraPeer(extraPeers, currentPlayerID));
	const titlesSheet = $derived(sheets.find((s) => s.type === 'titles'));
	const openTitles = $derived(unclaimedTitles(titlesSheet, claims, extraPeers));

	// The claimed title's id, the peer's own name, and the wording of the
	// title marginalia the peer gets stamped with. The last one is seeded from
	// the title so the field is never a blank canvas — the player edits "The
	// Heretic" into their own phrasing rather than inventing one cold.
	let extraTitleID = $state('');
	const extraPeerText = useSavedText(() => `prologue:extrapeer:name`);
	// Saved per title, opening as the title's own name.
	const extraTitleText = useSavedText(
		() => (extraTitleID ? `prologue:extrapeer:title:${extraTitleID}` : null),
		() => titlesSheet?.choices.find((c) => c.id === extraTitleID)?.name ?? '',
	);
	let creatingExtra = $state(false);

	const selectedTitle = $derived(openTitles.find((t) => t.id === extraTitleID) ?? null);

	// Switching titles resets the wording to the new title's name, discarding
	// whatever was there. Owner's ruling (2026-08-09): picking a different
	// title *is* the signal that the old wording is unwanted — why else switch?
	// Preserving it only leaves a peer described as one title and stamped with
	// another.
	function pickTitle(title: PrologueChoice) {
		// Leaving a title throws its wording away; a title picked afresh opens as its name.
		extraTitleText.clear();
		extraTitleID = extraTitleID === title.id ? '' : title.id;
	}

	// The done row's answer (D6): who they actually wrote, and which title it
	// spent — "you created your extra peer" is the one thing the reader can
	// already see from the tick.
	const extraPeerAnswer = $derived.by(() => {
		if (!myExtraPeer) return undefined;
		const asset = assets.find((a) => a.id === myExtraPeer.asset_id);
		// The sheet's current name for the title. An orphan row whose text matched
		// no tile finds none, and the answer is just the peer.
		const titleName = titlesSheet?.choices.find((c) => c.id === myExtraPeer.tile_id)?.name;
		return asset && titleName ? `${asset.name}, ${titleName}` : (asset?.name ?? titleName);
	});

	async function submitExtraPeer() {
		if (!extraTitleID || !extraPeerText.value.trim() || !extraTitleText.value.trim() || creatingExtra) return;
		creatingExtra = true;
		error = '';
		try {
			const sent = sendingAll(extraPeerText, extraTitleText);
			const result = await createExtraPeer(
				gameID,
				extraTitleID,
				extraPeerText.value.trim(),
				extraTitleText.value.trim(),
			);
			sent();
			// The asset.created WS event may already have appended this peer (its
			// handler dedups by id); only append if it hasn't, so we don't end up
			// with two rows for one peer. See [[optimistic-append-ws-dup]].
			if (!assets.find((a) => a.id === result.asset.id)) {
				assets = [...assets, result.asset];
			}
			extraTitleID = '';
			onReload();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not create extra peer.';
			// The page's resync re-reads the table and tells the view to reload, so no onReload here.
			onResync?.();
		} finally {
			creatingExtra = false;
		}
	}

	// ── Give every asset a marginalia (hard) ─────────────────────────────────
	const myBlankAssets = $derived(blankAssets(assets, currentPlayerID));
	// What the done row says instead of "everything is fine": how many things
	// it is actually vouching for (D6 — a finished item spends its line on the
	// answer). Same live-assets rule as blankAssets, so the two can't disagree.
	const myAssetCount = $derived(
		currentPlayerID == null ? 0 : assets.filter((a) => a.owner_id === currentPlayerID && !a.is_destroyed).length,
	);

	// ── Shore up at-risk assets (soft) ────────────────────────────────────────
	// Blank assets are a subset of the at-risk set, and they already have their
	// own hard item above — so the soft nudge counts only the rest, otherwise
	// one asset would be scolded twice on the same page.
	const riskCount = $derived(myAtRiskCount(assets, currentPlayerID) - myBlankAssets.length);

	// ── Ready toggle ─────────────────────────────────────────────────────────
	const blockedReason = $derived(
		readyBlockedReason(mcNamed, players.length, myExtraPeer != null, myBlankAssets.length),
	);
	const myReady = $derived(isReady(closingReady, currentPlayerID));
	const notReadyIDs = $derived(new Set(notReadyPlayerIDs(players, closingReady)));
	const readyCount = $derived(players.length - notReadyIDs.size);

	// ── The one sentence above the list ──────────────────────────────────────
	// The page's answer to "what is my situation", in a sentence. It says what is
	// outstanding and nothing about whose move it is (the heading's who-line and
	// the clocks on the player chips say that). The blockedReason line stays under
	// the button as the disabled button's visible twin.
	const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];
	function numberWord(n: number): string {
		return NUMBER_WORDS[n] ?? String(n);
	}
	function sentenceCase(s: string): string {
		return s.charAt(0).toUpperCase() + s.slice(1);
	}

	// The hard items still outstanding, one clause each, in readyBlockedReason's
	// order — so this sentence and the button's reason can never name different
	// things first.
	const outstanding = $derived.by<string[]>(() => {
		const out: string[] = [];
		if (!mcNamed) out.push('your main character needs a name');
		if (needsPeer && myExtraPeer == null) out.push('your court needs an extra peer');
		const blank = myBlankAssets.length;
		if (blank > 0) {
			out.push(
				blank === 1 ? 'one asset still carries no marginalia' : `${blank} of your assets still carry no marginalia`,
			);
		}
		return out;
	});

	// "both of you" beats "all two of you"; nothing else in the range 2–5 needs
	// a special case.
	const everyoneClause = $derived(players.length === 2 ? 'both of you' : `all ${numberWord(players.length)} of you`);

	let savingReady = $state(false);
	async function toggleReady() {
		if (savingReady || (blockedReason && !myReady)) return;
		savingReady = true;
		error = '';
		try {
			await setClosingReady(gameID, !myReady);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not update readiness.';
			// The page's resync re-reads the table and tells the view to reload, so no onReload here.
			onResync?.();
		} finally {
			savingReady = false;
		}
	}
</script>

<!-- Row glyphs. The tear is the log's own mark for a torn note — the exact
     thing these assets are one of away from destruction — borrowed by name
     the way the chat bar borrows `chat` (LogMark's doc comment). The flag is
     a component so the lobby's tones row and this one can't drift. -->
{#snippet tearGlyph()}
	<!-- LogMark fills whatever box it is given, so the box is here: 16px, the
	     size FlagGlyph draws itself at, or the two nudges' marks disagree by
	     2px in the same list. -->
	<span class="tear-mark"><LogMark family="tear" /></span>
{/snippet}
{#snippet flagGlyph()}
	<FlagGlyph />
{/snippet}

<div class="closing-stage">
	{#if error}
		<ErrorText message={error} />
	{/if}

	<!-- What is outstanding, in one sentence. The step's heading (drawn by the page)
	     says what is asked, so this adds only the thing a player decides on. -->
	<p class="closing-lede">
		{#if myReady}
			{notReadyIDs.size === 0 ? 'Everyone is ready. The Main Event begins now.' : "You're ready."}
		{:else if outstanding.length > 0}
			{sentenceCase(numberWord(outstanding.length))}
			{outstanding.length === 1 ? 'thing' : 'things'} left before you can ready up: {outstanding.join('; ')}.
		{:else}
			Nothing left to settle. Ready up when you're happy with your court.
		{/if}
	</p>

	<div class="checklist">
		<!-- Done items are one row carrying their answer; blockers stay open
		     with their form (R4). Neither is ever behind a caret. Every title is
		     main text: only a done row's tick and a state word on the right ("4 AT
		     RISK") take a colour, so no tone is passed for the blockers or the two
		     nudges. -->
		{#if mcNamed}
			<ChecklistRow title="Name your main character" subtitle={myMainCharacter?.name} tone="done" glyph="tick" />
		{:else}
			<ChecklistRow title="Name your main character" glyph="circle">
				<p class="item-copy">Currently: {myMainCharacter?.name ?? '—'}</p>
				<div class="item-form">
					<input
						type="text"
						bind:value={mcRenameDraft.value}
						placeholder="Name your main character"
						maxlength={TEXT_LIMITS.NAME}
						aria-label="New main character name"
					/>
					<button
						class="action-btn secondary"
						onclick={submitMcRename}
						disabled={!mcRenameDraft.value.trim() || savingMcRename}
					>
						{savingMcRename ? '…' : 'Save name'}
					</button>
				</div>
			</ChecklistRow>
		{/if}

		{#if needsPeer}
			{#if myExtraPeer}
				<ChecklistRow title="Create an extra peer" subtitle={extraPeerAnswer} tone="done" glyph="tick" />
			{:else}
				<ChecklistRow title="Create an extra peer" glyph="circle">
					<p class="item-copy">A court this small is a thin cast. Take one title nobody claimed and give it a face.</p>
					<!-- Title first, then the authoring form: the description under the
					     chosen chip is the prompt the peer is written from, so there is
					     nothing to write until a title is picked. The sub-heading names
					     its part with no number: the form's own labels follow. -->
					<div class="extra-title">
						<p class="sub-heading">Claim a title</p>
						{#if openTitles.length === 0}
							<p class="muted-text small" style="margin:0;">No titles remain.</p>
						{:else}
							<div class="title-chip-row">
								{#each openTitles as t (t.id)}
									<button
										type="button"
										class="title-chip"
										class:active={extraTitleID === t.id}
										aria-pressed={extraTitleID === t.id}
										onclick={() => pickTitle(t)}
									>
										{t.name}
									</button>
								{/each}
							</div>
						{/if}
					</div>

					{#if selectedTitle}
						{#if selectedTitle.description}
							<p class="title-desc">{selectedTitle.description}</p>
						{/if}
						<AssetCreationForm
							{gameID}
							assetType="peer"
							bind:name={extraPeerText.value}
							bind:marginalia={extraTitleText.value}
							disabled={creatingExtra}
							nameLabel="Name"
							marginaliaLabel="The title, in your words"
							namePlaceholder="Name your peer…"
							marginaliaPlaceholder="How does this title sit on them?"
						/>
						<button
							class="action-btn secondary"
							onclick={submitExtraPeer}
							disabled={!extraPeerText.value.trim() || !extraTitleText.value.trim() || creatingExtra}
						>
							{creatingExtra ? '…' : 'Create peer'}
						</button>
					{/if}
				</ChecklistRow>
			{/if}
		{/if}

		{#if myBlankAssets.length === 0}
			<ChecklistRow
				title="Give every asset a marginalia"
				subtitle={myAssetCount === 1 ? 'Your one asset has marginalia.' : `All ${myAssetCount} have marginalia.`}
				tone="done"
				glyph="tick"
			/>
		{:else}
			<ChecklistRow title="Give every asset a marginalia" glyph="circle">
				<p class="item-copy">
					{myBlankAssets.length}
					{myBlankAssets.length === 1 ? 'asset has' : 'assets have'} nothing written on
					{myBlankAssets.length === 1 ? 'it' : 'them'} yet. An asset with no marginalia can never be broken — or lost.
				</p>
				<ul class="blank-list">
					{#each myBlankAssets as a (a.id)}
						<li class="blank-item">
							<AssetTypeIcon type={a.asset_type} size={14} />
							<span class="blank-name"><AssetName name={a.name} id={a.id} /></span>
						</li>
					{/each}
				</ul>
				<button class="action-btn secondary" onclick={() => onOpenRetinue?.()}>Open Retinue</button>
			</ChecklistRow>
		{/if}

		<!-- Both nudges open a panel elsewhere, so both take the arrow, never a
		     caret (D1). The count rides in the state word. -->
		{#if riskCount > 0}
			<ChecklistRow
				title="Shore up at-risk assets"
				subtitle="One tear from destruction."
				glyph={tearGlyph}
				action="navigate"
				onSelect={() => onOpenRetinue?.()}
				state={{ text: `${riskCount} at risk`, tone: 'risk' }}
			/>
		{/if}

		<!-- The lobby offers the same item as an invitation; here it is a
		     deadline, and the copy is the only thing that says so (D6). -->
		<ChecklistRow
			title="Tones: last chance"
			subtitle="They lock when the Main Event begins."
			glyph={flagGlyph}
			action="navigate"
			onSelect={onOpenTones}
			state={{ text: tonesSetCount > 0 ? `${tonesSetCount} set` : 'none yet', tone: 'neutral' }}
		/>
	</div>

	<div class="ready">
		<button
			class="action-btn primary done-btn"
			class:active={myReady}
			disabled={savingReady || (!myReady && blockedReason != null)}
			title={!myReady ? (blockedReason ?? undefined) : undefined}
			onclick={toggleReady}
		>
			{savingReady ? '…' : myReady ? 'Ready ✓ (tap to undo)' : "I'm ready"}
		</button>
		<p class="muted-text">
			{#if !myReady && blockedReason}{blockedReason}{/if}
			{readyCount} of {players.length} ready; the table moves on the moment {everyoneClause} are.
		</p>
	</div>

	<!-- Below the button on purpose: this is an overview of the Main Event, not part
	     of getting ready. Nothing in it would change what a player settles above. -->
	<div class="stage-set">
		<p class="sub-heading">The stage is set</p>
		<p class="muted-text">Here is the court as it now stands.</p>
		<StandingsRecap
			{players}
			{rankings}
			{scores}
			{assets}
			{laws}
			{rumors}
			{currentPlayerID}
			{onOpenRetinue}
			{onOpenLaws}
			{onOpenRumors}
		/>
	</div>
</div>

<style>
	.closing-stage {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}
	.closing-lede {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}

	.tear-mark {
		display: block;
		width: 16px;
		height: 16px;
	}

	/* A list of tappable rows: the lines between them are the rows' own. */
	.checklist {
		display: flex;
		flex-direction: column;
	}

	/* A sub-heading: a small deep-gold label (12px, uppercase, letter-spaced) that
	   names one part of the screen. */
	.sub-heading {
		margin: 0;
		color: var(--color-text-gold);
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.1em;
	}

	/* ── Blocker bodies ───────────────────────────────────────────────────── */
	.item-copy {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	.item-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: end;
	}
	.item-form input {
		flex: 1 1 12rem;
		min-width: 0;
	}

	/* Blank-asset list: names the offending assets so the player knows what to
	   open the Retinue for. Asset names render italic app-wide. */
	.blank-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.blank-item {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.blank-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	/* The main button and the one sentence about it: a group, so tight. */
	.ready {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.ready .muted-text {
		line-height: 1.5;
	}

	.stage-set {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.stage-set .muted-text {
		line-height: 1.5;
	}

	.extra-title {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* The claimed title's sheet description — the fiction the peer is written
	   from. Quoted-source treatment (a rule, upright: italic is for assets), not a
	   form hint. */
	.title-desc {
		margin: 0;
		padding-left: var(--space-3);
		border-left: 2px solid var(--color-border-piece);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	/* Chips that wrap: a title is a choice you can touch, so it is a chip (fully
	   rounded, a control's neutral border). The one you picked wears the bright-gold
	   border and text, with no fill: selection is never shown by a wash. */
	.title-chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.title-chip {
		min-height: var(--size-tap);
		padding: 0 var(--space-4);
		border-radius: var(--radius-chip);
		border: 1px solid var(--color-border-control);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-body);
		text-align: center;
		cursor: pointer;
	}
	.title-chip.active {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
		color: var(--color-you);
	}
	.title-chip:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
</style>
