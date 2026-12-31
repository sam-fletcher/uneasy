<!-- PublicRecord.svelte
  The Public Record's Events list: the thirteen rows of the timeline, each with
  its plans and scenes. A ranking mark stands between rows 4|5, 8|9 and 12|13,
  where the rankings update (the same LogMark the chat feed's ranking card
  carries, so one symbol means the same thing on both surfaces), and one more
  row, the Shake-Up, follows row 13: future from the start of the Main Event,
  current during the Shake-Up (its three Esteem / Knowledge / Power pips fill in
  as categories complete) and past once the game ends. The game doesn't just stop
  at row 13; it always has a finale ahead of it.

  It is a pane, not an overlay: the table page gives it a column (or a tab) and
  the Events / Laws / Rumors chips at its foot choose what the pane shows. It
  fills whatever it is put in and scrolls inside.

  A LINE is a plan, a scene or a newcomer Make Introductions delayed to the row, drawn as a tappable row (tapRow.css, ending in the
  arrow mark because it opens somewhere else): the preparer's shape, the name,
  at most one status word, the arrow. Tapping it opens Chat at that point (on a
  phone the page switches to the Chat tab; in columns it scrolls the chat column).
  While a tap's jump waits on the server (lib/record/recordJump), what was tapped says "…":
  a pip in place of its number or letter, a line in place of its arrow.
  A row's number and an empty row do nothing. Besides a line, only a PIP responds
  to a tap: the Prologue's row has one a round (1, 2, 3) and the Shake-Up's one an
  act (E, K, P), and each opens Chat where its round or act began (owner,
  2026-12-27, DECISIONS "The Prologue's chat"). One that hasn't begun is a picture.

  The CURRENT row is marked by a deep gold number and a 2px deep gold bar down its
  left edge, with no fill; every other number is faint. A row the plan picker is
  pointing at (the shared `highlightedRow` store) takes the info blue for the same
  two marks instead, since "prepare here" is the blue cue.

  What a line says about its plan (the status word) is decided in
  #lib/record/recordLines, where a test pins it.

  The Prologue (and the lobby before it) shows the same thirteen blank rows. The list starts with
  its heading, "Events" with the "?" that opens Help at this tab (RecordHeading), and a row for
  the Prologue stands above row 1, as the Shake-Up's stands below row 13: its sunrise mark and
  "The Prologue", gold with the bar while the Prologue is being played and faint before and after
  (DECISIONS, Screen anatomy, "Laws and rumors explained"). Its pips show from the Prologue's start
  and stay for the rest of the game.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/statusText.css';
	import { tick } from 'svelte';
	import type { RecordRow, LateArrival, Plan, Player, GamePhase } from '#lib/api/index.js';
	import { highlightedRow } from '#lib/highlight.js';
	import { PLAN_SHORT } from '#lib/components/plans/shared.js';
	import { planStatusWord, sceneSummary } from '#lib/record/recordLines.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import RecordHeading from '#lib/components/RecordHeading.svelte';
	import type { Tapped } from '#lib/record/recordJump.svelte.js';

	interface Props {
		rows: RecordRow[];
		currentRow: number;
		/** Drives the Prologue's and the Shake-Up's rows (future/current/past). */
		phase: GamePhase;
		/** Current shake-up category, if phase is 'shake_up'; fills the pips. */
		shakeUpCategory: string | null;
		/** The Prologue round whose claims are open, null otherwise (the table page's
		 *  `prologueChoosingRound`); fills the Prologue's pips. */
		prologueRound: number | null;
		/** The Prologue's closing step: every round is done though the phase is still 'prologue'. */
		prologueClosing: boolean;
		/** Map of player_id → display_name, for a line's accessible name. */
		playerNames: Map<number, string>;
		/** Whose shape a line carries (the plan's preparer, the scene's author). */
		players: Player[];
		/** Tapping a plan line → open chat at that plan. The status decides which
		 *  post that is (a line sits at the plan's *resolution* row, so anything past
		 *  'pending' anchors at plan.resolving) — the caller maps it; see jumpToPlan
		 *  in lib/record/recordJumps.svelte.ts. */
		onPlanJump?: (planID: number, status: Plan['status']) => void;
		/** Tapping a scene line → open chat at the row's first scene.started post.
		 *  (SceneEntry doesn't carry scene_id, so we anchor by row.) */
		onSceneJump?: (rowNumber: number, entryID: number) => void;
		/** Tapping a delayed newcomer's line → open chat where they were delayed, or where they arrived. */
		onArrivalJump?: (arrival: LateArrival) => void;
		/** Pressing a Prologue pip → open chat where that round (1–3) began. */
		onRoundJump?: (round: number) => void;
		/** Pressing a Shake-Up pip → open chat where that act began. */
		onActJump?: (category: string) => void;
		/** The line or pip whose jump is waiting, which says "…". */
		waiting?: Tapped | null;
	}

	const {
		rows,
		currentRow,
		phase,
		shakeUpCategory,
		prologueRound,
		prologueClosing,
		playerNames,
		players,
		onPlanJump,
		onSceneJump,
		onArrivalJump,
		onRoundJump,
		onActJump,
		waiting = null,
	}: Props = $props();

	const TOTAL_ROWS = 13;
	const ENGRAILED_AFTER = new Set([4, 8, 12]);

	// ── The Prologue row ──────────────────────────────────────────────────────
	// Above row 1, in every phase: current while the Prologue is played, past once it is over,
	// and not yet in the lobby. The same vocabulary as rowState(), so the scroll-into-view effect
	// below, which looks for [data-state="current"], lands here during the Prologue.
	const prologueRowState = $derived<'past' | 'current' | 'future'>(
		phase === 'lobby' ? 'future' : phase === 'prologue' ? 'current' : 'past',
	);

	// ── Pips ──────────────────────────────────────────────────────────────────
	// One vocabulary for both edge rows: done, being played, not begun.
	type PipState = 'done' | 'current' | 'pending';
	// The name of a pip that can be pressed, which says where it goes.
	const PIP_WORDS: Record<PipState, string> = { done: 'done', current: 'being played', pending: 'not begun' };

	const PROLOGUE_ROUNDS = [1, 2, 3] as const;
	// Pips from the Prologue's start on; the lobby has none.
	const showProloguePips = $derived(phase !== 'lobby');
	function prologuePipState(round: number): PipState {
		// Every later phase, and the closing, have played all three.
		if (phase !== 'prologue' || prologueClosing) return 'done';
		if (prologueRound == null) return 'pending';
		return round < prologueRound ? 'done' : round === prologueRound ? 'current' : 'pending';
	}

	// ── The Shake-Up row ──────────────────────────────────────────────────────
	const SHAKEUP_CATEGORIES = ['esteem', 'knowledge', 'power'] as const;
	const SHAKEUP_INITIALS: Record<(typeof SHAKEUP_CATEGORIES)[number], string> = {
		esteem: 'E',
		knowledge: 'K',
		power: 'P',
	};
	const SHAKEUP_NAMES: Record<(typeof SHAKEUP_CATEGORIES)[number], string> = {
		esteem: 'Esteem',
		knowledge: 'Knowledge',
		power: 'Power',
	};
	// Same 'past' | 'current' | 'future' vocabulary as rowState(), so the same
	// styling applies, and the scroll-into-view effect below (which looks for
	// [data-state="current"]) lands here once the Shake-Up starts: every real row
	// is 'past' by then.
	const shakeUpRowState = $derived<'past' | 'current' | 'future'>(
		phase === 'ended' ? 'past' : phase === 'shake_up' ? 'current' : 'future',
	);
	// The pips only mean something once the Shake-Up is under way: before it
	// there is nothing to fill in.
	const showPips = $derived(phase === 'shake_up' || phase === 'ended');
	function shakeUpPipState(cat: (typeof SHAKEUP_CATEGORIES)[number]): PipState {
		if (phase === 'ended') return 'done';
		if (phase !== 'shake_up' || !shakeUpCategory) return 'pending';
		const curIdx = SHAKEUP_CATEGORIES.indexOf(shakeUpCategory as (typeof SHAKEUP_CATEGORIES)[number]);
		if (curIdx < 0) return 'pending';
		const idx = SHAKEUP_CATEGORIES.indexOf(cat);
		return idx < curIdx ? 'done' : idx === curIdx ? 'current' : 'pending';
	}

	const planLabel = (p: Plan) => PLAN_SHORT[p.plan_type] ?? p.plan_type;
	// A cancelled plan is never listed: it is only cancelled because no valid row
	// exists for it (a delay reveal past row 13 with no Explosive Finale slot), so
	// its row_number is NULL and it never appears in row.plans at all.
	const playerOf = (id: number) => players.find((p) => p.id === id) ?? null;
	const nameOf = (id: number) => playerNames.get(id) ?? '?';

	// Index incoming rows by row_number so we can render a complete 1–13
	// list even before the backend has populated every row.
	const rowMap = $derived(new Map(rows.map((r) => [r.row_number, r])));
	const rowAt = (n: number): RecordRow | undefined => rowMap.get(n);
	const rowState = (n: number): 'past' | 'current' | 'future' =>
		n < currentRow ? 'past' : n === currentRow ? 'current' : 'future';
	const hasLines = (row: RecordRow | undefined) =>
		!!row && (row.plans.length > 0 || row.entries.length > 0 || !!row.arrivals?.length);

	// ── Scroll the current row into view ──────────────────────────────────────
	// Without this the list opens at row 1 and the focus player has to scroll
	// every time. It runs when the list first renders, and the page mounts the
	// list again each time Events is chosen, so it lands on the current row
	// each time.
	let rowListEl = $state<HTMLOListElement | null>(null);
	$effect(() => {
		if (!rowListEl) return;
		void tick().then(() => {
			const el = rowListEl?.querySelector('[data-state="current"]') as HTMLElement | null;
			el?.scrollIntoView({ block: 'center' });
		});
	});
</script>

<!-- A pip in its 44px place. One that has begun is a button; one that hasn't stays a picture. -->
{#snippet pip(mark: string, state: PipState, name: string, key: Tapped, open: () => void)}
	{#if state === 'pending'}
		<span class="pip-slot">
			<span class="pip" data-state={state} role="img" aria-label="{name}, {PIP_WORDS[state]}">{mark}</span>
		</span>
	{:else}
		<button
			type="button"
			class="pip-slot"
			aria-label="{name}, {PIP_WORDS[state]}. Open in Chat"
			aria-busy={waiting === key ? 'true' : undefined}
			onclick={open}
		>
			<span class="pip" data-state={state} aria-hidden="true">{waiting === key ? '…' : mark}</span>
		</button>
	{/if}
{/snippet}

<div class="record">
	<!-- The engrailed pattern (a row of small scallops), drawn once and used by the
	     three ranking dividers. Not display:none: some browsers won't paint a
	     pattern whose svg isn't rendered. -->
	<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">
		<defs>
			<pattern id="record-engrailed" width="10" height="6" patternUnits="userSpaceOnUse">
				<path
					d="M0 0.5A5 5 0 0 0 10 0.5"
					fill="none"
					stroke-width="1"
					style="stroke: var(--color-border-warm-antique)"
				/>
			</pattern>
		</defs>
	</svg>

	<ol class="row-list" bind:this={rowListEl}>
		<li class="heading-item"><RecordHeading title="Events" /></li>

		<li class="prologue-row" data-state={prologueRowState}>
			<span class="row-num edge-mark"><span class="sun"><LogMark family="prologue" /></span></span>
			<span class="edge-label">The Prologue</span>
			{#if showProloguePips}
				<span class="pips" role="group" aria-label="Prologue rounds">
					{#each PROLOGUE_ROUNDS as round (round)}
						{@render pip(String(round), prologuePipState(round), `Round ${round}`, `round:${round}`, () =>
							onRoundJump?.(round),
						)}
					{/each}
				</span>
			{/if}
		</li>

		<!-- Keyed by position: a fixed run of rows 1..N, never reordered. -->
		{#each Array(TOTAL_ROWS) as _, i (i)}
			{const n = $derived(i + 1)}
			{const row = $derived(rowAt(n))}
			<li class="record-row" data-state={rowState(n)} class:highlighted={$highlightedRow === n}>
				<span class="row-num" class:with-lines={hasLines(row)}>
					<span class="sr-only">Row&nbsp;</span>{n}
				</span>
				{#if row && hasLines(row)}
					<div class="lines">
						<!-- First, as they come first on the row. -->
						{#each row.arrivals ?? [] as arrival (arrival.id)}
							{const verb = $derived(arrival.asset_id == null ? 'arrives' : 'arrived')}
							{const busy = $derived(waiting === `arrival:${arrival.id}`)}
							<button
								class="tap-row line"
								aria-busy={busy ? 'true' : undefined}
								onclick={() => onArrivalJump?.(arrival)}
								aria-label="{arrival.name} {verb}, by {nameOf(arrival.player_id)}. Open in Chat"
							>
								<PlayerShape player={playerOf(arrival.player_id)} />
								<span class="peer-mark"><AssetTypeIcon type="peer" /></span>
								<span class="line-text arrival-line"><AssetName name={arrival.name} inControl /> {verb}</span>
								<RowMark kind="arrow" {busy} />
							</button>
						{/each}
						{#each row.plans as plan (plan.id)}
							{const word = $derived(planStatusWord(plan))}
							{const busy = $derived(waiting === `plan:${plan.id}`)}
							<button
								class="tap-row line"
								aria-busy={busy ? 'true' : undefined}
								onclick={() => onPlanJump?.(plan.id, plan.status)}
								aria-label="{planLabel(plan)} by {nameOf(plan.preparer_id)}{word ? `, ${word.text}` : ''}. Open in Chat"
							>
								<PlayerShape player={playerOf(plan.preparer_id)} />
								<span class="line-text">{planLabel(plan)}</span>
								{#if word}
									<span
										class="status-word"
										class:success={word.tone === 'success'}
										class:danger={word.tone === 'danger'}
									>
										{word.text}
									</span>
								{/if}
								<RowMark kind="arrow" {busy} />
							</button>
						{/each}
						{#each row.entries as entry (entry.id)}
							{const scene = $derived(sceneSummary(entry.body))}
							{const busy = $derived(waiting === `entry:${entry.id}`)}
							<button
								class="tap-row line"
								aria-busy={busy ? 'true' : undefined}
								onclick={() => onSceneJump?.(entry.row_number, entry.id)}
								aria-label="{scene.isScene ? 'Scene' : 'Note'} by {nameOf(entry.author_id)}: {scene.text}. Open in Chat"
							>
								<PlayerShape player={playerOf(entry.author_id)} />
								{#if scene.isScene}
									<span class="scene-mark"><LogMark family="scene" /></span>
								{/if}
								<span class="line-text" class:scene-line={scene.isScene}>{scene.text}</span>
								<RowMark kind="arrow" {busy} />
							</button>
						{/each}
					</div>
				{/if}
			</li>

			{#if ENGRAILED_AFTER.has(n)}
				<li class="engrailed">
					<span class="sr-only">Ranking update</span>
					<svg class="engrailed-line" height="6" aria-hidden="true">
						<rect width="100%" height="6" fill="url(#record-engrailed)" />
					</svg>
					<span class="engrailed-rank"><LogMark family="ranking" /></span>
					<svg class="engrailed-line" height="6" aria-hidden="true">
						<rect width="100%" height="6" fill="url(#record-engrailed)" />
					</svg>
				</li>
			{/if}
		{/each}

		<li class="shakeup-row" data-state={shakeUpRowState}>
			<span class="row-num edge-mark"><span class="burst"><LogMark family="shake_up" /></span></span>
			<span class="edge-label">The Shake-Up</span>
			{#if showPips}
				<span class="pips" role="group" aria-label="Esteem, Knowledge, Power">
					{#each SHAKEUP_CATEGORIES as cat (cat)}
						{@render pip(SHAKEUP_INITIALS[cat], shakeUpPipState(cat), SHAKEUP_NAMES[cat], `act:${cat}`, () =>
							onActJump?.(cat),
						)}
					{/each}
				</span>
			{/if}
		</li>
	</ol>
</div>

<style>
	/* ── The pane ──────────────────────────────────────────────────────────── */

	/* Fills its column and scrolls inside it. */
	.record {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--color-bg);
	}

	.defs {
		position: absolute;
		width: 0;
		height: 0;
	}

	/* 8px from the sides: the table page's one screen gutter (docs/style/layout-widths.md
	   "Layout widths"), the same as the Laws and Rumors lists beside it. */
	.row-list {
		position: relative;
		list-style: none;
		margin: 0;
		padding: 0 var(--layout-gutter) var(--space-4);
		overflow-y: auto;
		flex: 1;
	}

	/* The heading shares its height and left edge with Laws and Rumors (RecordHeading). */
	.heading-item {
		display: flex;
		flex-direction: column;
	}

	/* ── A row ─────────────────────────────────────────────────────────────── */

	/* The row is a pane of the list, not a thing to touch: a hairline under it,
	   no box and no fill. The current row's mark is the bar down its left edge,
	   drawn inset so it never changes the row's size. */
	.record-row {
		display: flex;
		border-bottom: 1px solid var(--color-border-quiet);
	}
	.record-row[data-state='current'],
	.prologue-row[data-state='current'],
	.shakeup-row[data-state='current'] {
		box-shadow: inset 2px 0 0 var(--color-accent);
	}
	/* The plan picker is pointing at this row. It wins over "current", so the two
	   never show as one gold and one blue bar. */
	.record-row.highlighted {
		box-shadow: inset 2px 0 0 var(--color-highlight);
	}

	/* The row's number: faint, except the current row's, which is deep gold (the
	   game's colour). It lines up with the first line, and an empty row is only as
	   tall as its number needs. */
	.row-num {
		flex: none;
		display: flex;
		align-items: center;
		box-sizing: border-box;
		width: 28px;
		height: 28px;
		padding-left: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text-faint);
	}
	.row-num.with-lines {
		height: var(--size-tap);
	}
	.record-row[data-state='current'] .row-num {
		color: var(--color-accent);
	}
	.record-row.highlighted .row-num {
		color: var(--color-highlight);
	}

	/* Whatever a row holds: delayed newcomers, then plans, then scenes. */
	.lines {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/* A line is a tapRow, but its hairline belongs to the row, not to each line,
	   so two plans in one row aren't ruled apart. The 44px floor stays. */
	.line {
		border-bottom: 0;
		/* A little air above and below a line that runs to two. It sits on the row, never on
		   the clamped text: padding on a clamped box shows the third line through it. */
		padding-top: var(--space-1);
		padding-bottom: var(--space-1);
		font-size: var(--text-small);
		color: var(--color-text);
	}

	/* A line carries no fixed length: a scene's summary is free text. Truncate rather than
	   let one push the row wider than its column; the tap opens the whole thing. */
	.line-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	/* A scene's line is the player's own sentence about it (at most 75 characters, which two lines at
	   375px hold), shown on up to two lines and then cut: the fallback for a proportional font that overflows, and for
	   plan entries, which run longer: the tap opens the rest in the chat. */
	.line-text.scene-line {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		white-space: normal;
		overflow-wrap: anywhere;
		line-height: 1.45;
	}

	/* A delayed newcomer's is never cut: its last word, "arrives" or "arrived", is the only one that tells
	   the two apart. A name is at most 50 characters. */
	.line-text.arrival-line {
		white-space: normal;
		overflow-wrap: anywhere;
		line-height: 1.45;
	}

	.scene-mark {
		display: flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-text-faint);
	}
	/* A delayed newcomer's: it says the line is a person and not a plan. The icon paints itself, so the
	   faint grey is set on it. */
	.peer-mark {
		display: flex;
		flex: none;
	}
	.peer-mark :global(.type-icon) {
		color: var(--color-text-faint);
	}

	/* ── Ranking dividers ───────────────────────────────────────────────────── */

	.engrailed {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		height: 20px;
		border-bottom: 1px solid var(--color-border-quiet);
	}
	.engrailed-line {
		flex: 1;
		min-width: 0;
	}

	/* The podium: the app's one ranking symbol, in deep gold, the game's colour. */
	.engrailed-rank {
		display: flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-accent);
	}

	/* ── The Shake-Up row ───────────────────────────────────────────────────── */

	/* The house burst, not a typed star: a typed symbol falls back to a different
	   font on every platform. Faint until the Shake-Up is under way. The Prologue's row above
	   row 1 is the same row with the sunrise: faint until the Prologue is played, and again once
	   it is over. A hairline closes it, as it closes every row; the Shake-Up's has none. */
	.prologue-row,
	.shakeup-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--size-tap);
		color: var(--color-text-faint);
	}
	.prologue-row {
		border-bottom: 1px solid var(--color-border-quiet);
	}
	/* The mark of both edge rows (the Prologue's sunrise, the Shake-Up's burst): in the row's own colour,
	   so it turns gold with its label while the row is current. `.row-num` paints a number faint, which a
	   mark must not inherit. */
	.edge-mark {
		height: auto;
		color: inherit;
	}
	.burst,
	.sun {
		display: flex;
		width: 16px;
		height: 16px;
	}
	.edge-label {
		font-size: var(--text-small);
	}
	.prologue-row[data-state='current'],
	.shakeup-row[data-state='current'] {
		color: var(--color-accent);
	}

	/* The pips sit at the row's right, each in a 44px square tap area side by side, so the squares
	   stand further apart than their size and the row stays as tall as it was. */
	.pips {
		display: flex;
		margin-left: auto;
	}
	/* The Prologue's row has a hairline inside its 44px: its pips take 1px less room than their
	   squares, which reach over the line. */
	.prologue-row .pips {
		height: calc(var(--size-tap) - 1px);
	}
	.pip-slot {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		width: var(--size-tap);
		height: var(--size-tap);
		padding: 0;
		background: none;
		border: none;
		border-radius: var(--radius-control);
	}
	button.pip-slot {
		cursor: pointer;
	}
	/* As a line's (tapRow.css). */
	button.pip-slot:hover {
		background: var(--color-surface);
	}
	button.pip-slot:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}

	/* A pip is a small piece with an initial in it: 20px square with a piece's
	   corner, not a circle, because a filled circle is a status dot and nothing
	   else ("new since you looked", "online") and a pip answers "which one". Done
	   is filled, the one in play is outlined in gold, the rest are quiet. Nothing
	   fades with opacity, which would take words under their floor. */
	.pip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		width: 20px;
		height: 20px;
		flex: none;
		border-radius: var(--radius-piece);
		border: 1px solid var(--color-border-control);
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--color-text-faint);
	}
	.pip[data-state='done'] {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-bg);
	}
	.pip[data-state='current'] {
		border-color: var(--color-accent);
		color: var(--color-accent);
	}

	/* Words for a screen reader only: off-screen for the eye. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
