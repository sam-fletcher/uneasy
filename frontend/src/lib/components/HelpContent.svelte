<!-- HelpContent.svelte
  The "how to play" reference, rendered in the header ? panel (HelpButton). The
  lobby's "Skim the basic rules" row opens that panel.

  TWO RULES (owner, 2026-12-03/04; the DECISIONS "The Help panel"):
    - Help explains the game, not the app. No sentence says what a button or a mark
      on screen does: the marks explain themselves, and the one legend (the asset card's)
      is the game's own words for what the mark stands for.
      One exception (owner, 2026-12-12): the Assets tab says a retinue opens from the
      player's name, with a picture of the chip, because a playtester never found theirs.
    - Help's examples are the app's own components fed made-up data, never drawings of
      them: DifficultyPiece, the asset card, DieTile, LogMark. The data is in
      helpExamples.ts, shaped as each real caller shapes it. A made-up player is
      "Alice" or "Bob", beside "You".

  Tabs follow the game's own structure rather than the app's screens, since that's how
  players think about it. The feedback row ends every tab, inside the scrolling body.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/chip.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/trackCode.css';
	import { trackCode, trackLabel } from '#lib/prologue/choosing.js';
	import { TRACK_ORDER } from './plans/shared';
	import PlanPeekLink from './peek/PlanPeekLink.svelte';
	import Chip from './shared/Chip.svelte';
	import LogMark from './LogMark.svelte';
	import CrownGlyph from './CrownGlyph.svelte';
	import AssetTypeIcon from './AssetTypeIcon.svelte';
	import AssetCardSelectable from './AssetCardSelectable.svelte';
	import DieTile from './plans/shared/DieTile.svelte';
	import DifficultyPiece from './plans/shared/DifficultyPiece.svelte';
	import FinishedStep from './plans/shared/FinishedStep.svelte';
	import DieMark from './shared/DieMark.svelte';
	import PlayerName from './shared/PlayerName.svelte';
	import PlayerChipPicture from './shared/PlayerChipPicture.svelte';
	import StarMark from './shared/StarMark.svelte';
	import type { Asset } from '#lib/api/index.js';
	import { LAWS_AND_RUMORS_WORDS } from '#lib/record/lawsRumorsWords.js';
	import { playerColor } from '#lib/players/playerColor.js';
	import {
		ALICE,
		BOB,
		EXAMPLE_AGAINST,
		EXAMPLE_ASSET,
		EXAMPLE_ASSET_COLOR,
		EXAMPLE_ASSET_KNOWN_SECRETS,
		EXAMPLE_DIFFICULTY,
		EXAMPLE_FOR,
		EXAMPLE_PLAYERS,
		EXAMPLE_ROLL,
		YOU,
		type ExampleDie,
	} from './helpExamples';

	// It only ever lives in the ? sheet. On a phone the help is a fixed height and the
	// body is the one scroll region, with the feedback row at the end of each tab's
	// content: Help never fills more of its column than that (the height rule below).
	// onFeedback: called when the feedback row's button is tapped — every caller
	// supplies this (per the no-sheet-nesting ruling, opening Feedback means the CALLER
	// closes whatever sheet it owns and opens its own separate Feedback sheet; this
	// component has no opinion on that).
	// tab: the tab it opens on. Callers leave it (Goal, below); the unit tests and the
	// screenshot specs use it to render each tab without a browser to tap through.
	type TabId = 'goal' | 'record' | 'plans' | 'rankings' | 'dice' | 'assets';
	let { onFeedback, tab: initialTab = 'goal' }: { onFeedback: () => void; tab?: TabId } = $props();

	const tabs: { id: TabId; label: string }[] = [
		{ id: 'goal', label: 'Goal' },
		{ id: 'record', label: 'Public Record' },
		{ id: 'rankings', label: 'Rankings' },
		{ id: 'plans', label: 'Plans' },
		{ id: 'assets', label: 'Assets' },
		{ id: 'dice', label: 'Dice' },
	];

	// Opens on Goal: it's the orientation tab, and a player who taps "?" without
	// knowing what the game IS gets that answer before the Public Record's
	// mechanics. Anyone past that point is one tap from where they were.
	// svelte-ignore state_referenced_locally
	let active = $state<TabId>(initialTab);

	// The body is the scroll region on a phone, and it would keep its place across a tab
	// change: a reader at the end of Assets who taps Dice would land halfway down it, past
	// its first paragraph. Each tab starts at its top.
	let bodyEl = $state<HTMLElement | null>(null);
	function pick(id: TabId) {
		active = id;
		if (bodyEl) bodyEl.scrollTop = 0;
	}

	// The Public Record's rows: the engrailed line with the podium stands after rows 4, 8
	// and 12, where the rankings update (the same marks PublicRecord.svelte draws; its
	// ENGRAILED_AFTER). The Shake-Up follows row 13.
	const RECORD_ROWS = Array.from({ length: 13 }, (_, i) => i + 1);
	const RANKING_AFTER = new Set([4, 8, 12]);

	// The four asset types for the Assets tab. The glyph comes from the real
	// AssetTypeIcon, so the help can never teach an icon the app no longer draws.
	const assetTypes: { id: Asset['asset_type']; label: string; desc: string }[] = [
		{ id: 'holding', label: 'Holding', desc: 'Land and buildings.' },
		{ id: 'peer', label: 'Peer', desc: 'The people of the court.' },
		{ id: 'artifact', label: 'Artifact', desc: 'Trinkets, relics, other objects.' },
		{ id: 'resource', label: 'Resource', desc: 'Materials, traditions, logistics.' },
	];

	// The three ranking tracks for the Rankings tab, by suit. The code and the name come
	// from choosing.ts's SUIT_MEANINGS (trackCode, trackLabel), the table the tiles read,
	// so the Help can't drift from the code a player sees on a tile.
	const rankingTracks: { suit: string; meaning: string }[] = [
		{ suit: 'C', meaning: 'The court obeys you.' },
		{ suit: 'D', meaning: 'Nothing is hidden from you.' },
		{ suit: 'S', meaning: 'The realm admires you.' },
	];

	// The twelve plans, grouped by category, for the Plans-tab reference grid. The order comes
	// from TRACK_ORDER, which the in-game plan sheet reads too, and each name is drawn by
	// PlanPeekLink (PLAN_SHORT), so the help can't drift from what a player sees when they
	// prepare. A name opens its plan's summary.
	const planGroups = (
		[
			['Power', 'power'],
			['Knowledge', 'knowledge'],
			['Esteem', 'esteem'],
		] as const
	).map(([category, track]) => ({
		category,
		plans: TRACK_ORDER[track],
	}));
</script>

{#snippet diceGroup(label: string, dice: ExampleDie[])}
	<div class="dice-group">
		<span class="dice-label">{label}</span>
		<div class="dice-row">
			<!-- Keyed by position: a fixed example, never reordered. -->
			{#each dice as d, i (i)}
				<DieTile face={d.face} color={playerColor(d.owner)} label={d.label} cancelled={d.cancelled} />
			{/each}
		</div>
	</div>
{/snippet}

<div class="help">
	<nav class="tabs" aria-label="Help topics">
		{#each tabs as tab (tab.id)}
			<Chip compact selected={active === tab.id} onclick={() => pick(tab.id)}>{tab.label}</Chip>
		{/each}
	</nav>

	<div class="body" bind:this={bodyEl}>
		{#if active === 'goal'}
			<p>
				<em>Uneasy Lies the Head</em> is a story game for 2-5 players in a royal court. You each play a noble and the retinue
				around them, scheming for Power, Knowledge, and Esteem.
			</p>
			<p>
				There's no winner, but the game works best if everyone embraces the competitive, political nature of the game.
			</p>

			<p>Play at any pace:</p>
			<div class="pace-pair">
				<div class="pace-item">
					<h5 class="pace-head">In real time</h5>
					<span class="pace-text">Everyone together, maybe in a voice or video call, making moves live.</span>
				</div>
				<div class="pace-item">
					<h5 class="pace-head">Play by post</h5>
					<span class="pace-text">Take your turn, close the tab, come back tomorrow.</span>
				</div>
			</div>
		{/if}

		{#if active === 'record'}
			<div class="record-intro">
				<!-- The record's own marks (PublicRecord.svelte): a hairline per row, and at
				     rows 4|5, 8|9 and 12|13 the engrailed line with the podium. The
				     Shake-Up's house burst stands under row 13. The pattern is drawn once
				     and not display:none: some browsers won't paint a pattern whose svg
				     isn't rendered. -->
				<figure
					class="diagram-record"
					aria-label="The Public Record: the Prologue, then the 13 rows played top to bottom, with a ranking mark after rows 4, 8 and 12 and the Shake-Up after the last row."
				>
					<!-- The Prologue's row above row 1, as PublicRecord draws it, with its own caption as the
					     Shake-Up has below. -->
					<figcaption class="rec-cap rec-cap-top">The Prologue</figcaption>
					<svg class="rec-defs" width="0" height="0" aria-hidden="true" focusable="false">
						<defs>
							<pattern id="help-engrailed" width="10" height="6" patternUnits="userSpaceOnUse">
								<path
									d="M0 0.5A5 5 0 0 0 10 0.5"
									fill="none"
									stroke-width="1"
									style="stroke: var(--color-border-warm-antique)"
								/>
							</pattern>
						</defs>
					</svg>
					<ol class="rec" aria-hidden="true">
						<li class="rec-row rec-prologue">
							<span class="rec-num rec-sun"><LogMark family="prologue" /></span><span class="rec-line"></span>
						</li>
						{#each RECORD_ROWS as n (n)}
							<li class="rec-row"><span class="rec-num">{n}</span><span class="rec-line"></span></li>
							{#if RANKING_AFTER.has(n)}
								<li class="rec-rank">
									<svg class="engrailed-line" height="6">
										<rect width="100%" height="6" fill="url(#help-engrailed)" />
									</svg>
									<span class="rec-podium"><LogMark family="ranking" /></span>
									<svg class="engrailed-line" height="6">
										<rect width="100%" height="6" fill="url(#help-engrailed)" />
									</svg>
								</li>
							{/if}
						{/each}
						<li class="rec-row rec-shake">
							<span class="rec-num rec-burst"><LogMark family="shake_up" /></span><span class="rec-line"></span>
						</li>
					</ol>
					<figcaption class="rec-cap">The Shake-Up</figcaption>
				</figure>
				<div class="record-text">
					<p>This is the Public Record, the game's timeline. It will fill up with events as you play.</p>
					<p>We step down it row by row, setting a scene on each and preparing plans that resolve on later rows.</p>
					<p>
						Rankings change at each <span class="podium-inline"><LogMark family="ranking" /></span> and in the Shake-Up, the
						game's last act.
					</p>
					<!-- The owner's words (2026-12-15): Help's three sentences for laws and rumors
					     together (lawsRumorsWords.ts). The empty Laws and Rumors tabs and the claim sheets
					     word it as two sentences of their own, one for each (LAW_WORDS, RUMOR_WORDS). "Not any
					     dice" is a DELIBERATE DEPARTURE from the book, which lets a decree change the
					     game's rules: RULINGS, "Deliberate departures from the book", and DECISIONS,
					     "Laws and rumors explained". Read both before editing these words. -->
					<p>{LAWS_AND_RUMORS_WORDS}</p>
				</div>
			</div>
			<!-- Deliberately no endgame-mode section here (owner ruling,
			     2026-07-28): choosing how the game ends is table admin, and
			     confronting a new player with it in Help costs them attention
			     they need elsewhere. The row 7 → 8 vote panel is the right and
			     sufficient first contact — it appears exactly once, at the
			     moment it matters, and explains itself in full
			     (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7). -->
		{/if}

		{#if active === 'plans'}
			<p>
				Twelve plans, in three categories. Each blends roleplaying with a dice roll, and resolves a few rows after you
				prepare it.
			</p>
			<p>The higher your rank in a category, the easier its plans are to attempt, and to defend against.</p>
			<!-- The owner's words (2026-12-04), the same claim as PrepareHelp.svelte's "Rank
			     changes" paragraph (ruled 2026-12-01): ranks update after rows 4, 8 and 12, and
			     the server blocks players ranked below the preparer from a prepared plan
			     (eligibility.go). -->
			<p>
				Each plan you prepare gains you a rank in its category when the ranks update, but a player who prepares a plan
				listed higher can still climb past you.
			</p>

			<!-- One grid rather than three stacked columns: the cells are placed
			     into shared rows so tier N of Power sits level with tier N of
			     Knowledge and Esteem. That alignment is the point — the
			     sentence above only reads as true if the columns line up. -->
			<div class="plan-grid">
				{#each planGroups as group, gi (group.category)}
					<h5 class="plan-cat" style:grid-column={gi + 1} style:grid-row={1}>{group.category}</h5>
					{#each group.plans as pt, pi (pt)}
						<span class="plan-item" style:grid-column={gi + 1} style:grid-row={pi + 2}>
							<!-- One block in the flex cell, so the name keeps its own width. -->
							<span><PlanPeekLink planType={pt} /></span>
						</span>
					{/each}
				{/each}
			</div>
		{/if}

		{#if active === 'rankings'}
			<p>After the prologue, everyone is ranked against each other in Power, Knowledge, and Esteem.</p>

			<ul class="type-list">
				{#each rankingTracks as t (t.suit)}
					<li class="type-row">
						<span class="track-code">{trackCode(t.suit)}</span>
						<span class="status-word">{trackLabel(t.suit)}</span>
						<span class="type-desc">{t.meaning}</span>
					</li>
				{/each}
			</ul>

			<p>
				The relevant rank sets the difficulty for dice rolls for plans (both when attempting them and when defending
				against them).
			</p>

			<!-- The real piece, fed a made-up view (helpExamples.ts). Rank 2 and not 3: at 3,
			     attempting and defending both give 3, which would hide that they count from
			     opposite ends. Rank 1 is the top, and an attempt's difficulty is the rank counted
			     from the easy end (the book's difficulty rule; lib/plans/difficulty.ts). -->
			<figure class="diagram">
				<DifficultyPiece view={EXAMPLE_DIFFICULTY} players={EXAMPLE_PLAYERS} readerID={YOU.id} />
				<figcaption>Your Knowledge rank is 2, so a Knowledge plan you attempt has difficulty 2.</figcaption>
			</figure>
		{/if}

		{#if active === 'dice'}
			<p>
				Some plans will require rolling dice — two to start, plus one for each asset you leverage. Other players can
				leverage their own assets to aid or interfere.
			</p>
			<p>The difficulty is how many distinct faces you need to succeed (a Make). Fewer is a failure (a Mar).</p>

			<!-- Checked against the game: the dice that count are the For pool's, less any an
			     opposing die with the same face cancels; here a 1 and a 6 survive, two
			     distinct faces against difficulty 3, a Mar. Only an actor's die is ever
			     cancelled (handler/rolls_dice.go cancelInterference), so Bob's 4 stays plain
			     and your 4 is struck. -->
			<figure class="diagram">
				<h5 class="fig-head">Example</h5>
				<p class="dice-story">
					<PlayerName player={ALICE} /> aided <PlayerName player={YOU} name="You" /> with one die.
					<PlayerName player={BOB} /> interfered with two: <PlayerName player={BOB} />'s 4 cancels your 4, and <PlayerName
						player={BOB}
					/>'s 5 matches nothing. That leaves a 1 and a 6: two distinct faces, one short of difficulty 3.
				</p>
				<div class="dice-groups">
					{@render diceGroup('For', EXAMPLE_FOR)}
					{@render diceGroup('Against', EXAMPLE_AGAINST)}
				</div>
				<!-- The finished roll's line, worded as DiceRollPanel words it. -->
				<div class="roll-line">
					<FinishedStep>
						{#snippet mark()}<DieMark size={16} />{/snippet}
						Rolled <span class="status-word danger">{EXAMPLE_ROLL.outcome}</span>
						· {EXAMPLE_ROLL.distinct} distinct faces, difficulty {EXAMPLE_ROLL.difficulty}
					</FinishedStep>
				</div>
			</figure>
		{/if}

		{#if active === 'assets'}
			<p>
				In most roleplaying games you play one character. Here you also play everything around them: the people who
				serve them, and the places and things they hold. Each is an asset, and together they're your retinue. Access
				every player's retinue from their name: <PlayerChipPicture player={YOU} name="You" />
			</p>
			<p>There are four types of asset:</p>

			<ul class="type-list">
				{#each assetTypes as t (t.id)}
					<li class="type-row">
						<AssetTypeIcon type={t.id} size={20} />
						<span class="status-word">{t.label}</span>
						<span class="type-desc">{t.desc}</span>
					</li>
				{/each}
			</ul>

			<p>
				Each asset has up to four marginalia — descriptive words or phrases that flesh out the asset. Writing marginalia
				is one of the best tools you have to set the stakes of the story.
			</p>
			<p>
				Adding and removing marginalia fundamentally changes the asset in the fiction. If a flaw gets torn off, that
				might represent character growth. If a belief or a utility is broken, it might be a tragedy.
			</p>

			<figure class="diagram">
				<h5 class="fig-head">Example</h5>
				<!-- The app's own card, shut, as the retinue draws it (no owner shape: every card
				     there has the same owner). Inert: it is a picture, so a tap must not open it
				     and change the page under the reader's thumb. -->
				<div class="ex-card" inert>
					<AssetCardSelectable
						asset={EXAMPLE_ASSET}
						ownerColor={EXAMPLE_ASSET_COLOR}
						showOwner={false}
						knownSecretCount={EXAMPLE_ASSET_KNOWN_SECRETS}
						viewerID={YOU.id}
					/>
				</div>
				<!-- The card's marks in the card's own order (the star, the die, the eyes, the
				     count), then the two that sit inside an open card. The eye is drawn here as
				     the card draws it: the card holds the drawing inline, with no component. -->
				<ul class="legend">
					<li class="leg-row">
						<span class="leg-mark leg-star"><StarMark size={14} /></span>
						<span class="leg-text">Your main character — a peer you play.</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark leg-die"><DieMark size={16} /></span>
						<span class="leg-text">Leveraged for a roll, until you refresh it.</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark leg-eye">
							<svg
								viewBox="0 0 24 24"
								width="15"
								height="15"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
							</svg>
						</span>
						<span class="leg-text">Secrets held by the asset that are known to you.</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark leg-eye">
							<svg
								viewBox="0 0 24 24"
								width="15"
								height="15"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /><line
									x1="3"
									y1="21"
									x2="21"
									y2="3"
								/>
							</svg>
						</span>
						<span class="leg-text">Secrets hidden from you. To learn them, you must take or break the asset.</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark leg-count"><span class="leg-note"><LogMark family="marginalia" /></span>3</span>
						<span class="leg-text">How many marginalia the asset still has.</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark"><CrownGlyph mark={{ role: 'successor', ordinal: 2 }} size={14} /></span>
						<span class="leg-text">
							A crown on a peer's marginalia means they are in the line of succession for the throne.
						</span>
					</li>
					<li class="leg-row">
						<span class="leg-mark leg-tear">torn</span>
						<span class="leg-text">
							A torn marginalia, caused by breaking the asset. Tear them all and the asset is destroyed.
						</span>
					</li>
				</ul>
			</figure>
		{/if}

		<!-- Feedback closes every tab, inside the scrolling body: it is something to find at
		     the end of what you were reading, not a bar that holds the screen. -->
		<div class="feedback">
			<span class="feedback-text">Something confusing or broken?</span>
			<button type="button" class="action-btn primary" onclick={onFeedback}>Send feedback</button>
		</div>
	</div>
</div>

<style>
	.help {
		display: flex;
		flex-direction: column;
		font-family: var(--font-serif);
		font-size: var(--text-body);
	}

	/* Tabs never scroll, and they are always two rows of three equal buttons, at every
	   width (owner, 2026-12-04). The old layout put all six on one row once the column was
	   400px or wider, but at the widest they still didn't fit one line, and a scrollbar's
	   width flipped the panel back to two rows: the row count jumped for no reason the
	   reader could see. A fixed grid ends that. Plain `flex-wrap` is still wrong: it fills
	   the first row greedily and strands a lone sixth tab on the second (Dice, at 408px).

	   24px (--space-5) between the buttons and the first line of text (owner,
	   2026-12-04): the first line used to sit hard under the chips. */
	.tabs {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-1);
		margin-bottom: var(--space-5);
	}

	.body {
		color: var(--color-text);
		line-height: 1.55;
	}

	/* The ? sheet on a phone: the help is a fixed height that fills the sheet, and
	   the BODY is the only scroll region. The feedback row is the last thing in it,
	   so a short tab ends with blank space under the row and the tallest scrolls to
	   it. The 130px allowance covers the sheet header, its padding, and the "How to
	   play" title above this component. */
	@media (max-width: 743px) {
		.help {
			height: calc(85dvh - 130px);
		}
		.help .tabs {
			flex-shrink: 0;
		}
		.help .body {
			flex: 1 1 auto;
			min-height: 0;
			overflow-y: auto;
		}
	}
	/* No list rules here on purpose: every tab teaches with a grid or a
	   figure rather than a bulleted list. Add them back alongside the markup
	   if a list ever returns. */
	.body :global(p) {
		margin: 0 0 var(--space-2);
	}

	/* A figure is drawn rather than touched, so it takes no box: its space and
	   its caption set it apart from the prose. */
	.diagram {
		margin: var(--space-3) 0 var(--space-2);
	}
	/* Figure heading — the same uppercase deep-gold label as .pace-head and
	   .plan-cat, so a worked example announces itself before the reader has to
	   infer it from the caption underneath. */
	.fig-head {
		margin: 0 0 var(--space-2);
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.12em;
		color: var(--color-accent);
	}
	.diagram figcaption {
		margin-top: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		line-height: 1.45;
	}

	/* ── Public Record (Record tab) ──────────────────────────────────────── */
	/* The timeline sits to the LEFT of the prose, mirroring where the Public Record
	   rail lives during play. It is drawn from the record's own marks at their real
	   size (100px wide, owner 2026-12-04), so its numbers share the screen's text sizes. */
	.record-intro {
		display: flex;
		gap: var(--space-4);
		align-items: flex-start;
	}
	.diagram-record {
		flex: 0 0 auto;
		width: 100px;
		margin: 0;
	}
	.rec-defs {
		position: absolute;
	}
	.rec {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rec-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		height: 18px;
	}
	.rec-num {
		flex: none;
		width: 1.25rem;
		text-align: right;
		font-size: var(--text-label);
		line-height: 1;
		color: var(--color-text-secondary);
	}
	.rec-line {
		flex: 1;
		min-width: 0;
		border-top: 1px solid var(--color-border-quiet);
	}
	/* The ranking divider, as PublicRecord draws it: scallops, the podium, scallops. */
	.rec-rank {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		height: 20px;
	}
	.engrailed-line {
		flex: 1;
		min-width: 0;
	}
	.rec-podium {
		display: flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-accent);
	}
	/* The Shake-Up's burst takes the number's place on a dashed deep-gold line; the Prologue's sunrise
	   does the same above row 1, on the same 2px dashed deep-gold line (the owner's drawing). */
	.rec-shake {
		margin-top: var(--space-1);
	}
	.rec-prologue {
		margin-bottom: var(--space-1);
	}
	.rec-sun,
	.rec-burst {
		display: flex;
		justify-content: flex-end;
		height: 16px;
		color: var(--color-accent);
	}
	.rec-sun :global(svg),
	.rec-burst :global(svg) {
		width: 16px;
		height: 16px;
	}
	.rec-shake .rec-line,
	.rec-prologue .rec-line {
		border-top: 2px dashed var(--color-accent);
	}
	.rec-cap {
		margin-top: var(--space-1);
		text-align: right;
		font-size: var(--text-small);
		color: var(--color-accent);
	}
	/* After .rec-cap, which it must beat: the Prologue's caption sits above the list, not below it. */
	.rec-cap.rec-cap-top {
		margin: 0 0 var(--space-1);
	}
	.record-text {
		flex: 1 1 auto;
		min-width: 0;
	}
	.record-text :global(p):first-child {
		margin-top: 0;
	}
	/* The podium inside a sentence, on the text's baseline. */
	.podium-inline {
		display: inline-flex;
		width: 16px;
		height: 16px;
		vertical-align: -0.2em;
		color: var(--color-accent);
	}
	.podium-inline :global(svg) {
		width: 100%;
		height: 100%;
	}

	/* ── Dice example (Dice tab) ─────────────────────────────────────────── */
	.dice-story {
		margin: 0 0 var(--space-3);
	}
	/* Two labelled groups side by side, as the roll draws its For and Against. */
	.dice-groups {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3) var(--space-5);
	}
	.dice-group {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}
	.dice-label {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	.dice-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.roll-line {
		margin-top: var(--space-3);
	}

	/* ── Pace pair (Goal tab) ────────────────────────────────────────────── */
	/* Two columns rather than a sentence each: the whole point is that the two
	   styles are equals, and side-by-side says that faster than prose can. A
	   thin rule over each column keeps them apart without a box. */
	.pace-pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-2);
		margin: var(--space-2) 0 var(--space-3);
	}
	.pace-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding-top: var(--space-2);
		border-top: 1px solid var(--color-border);
	}
	.pace-head {
		margin: 0;
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-accent);
	}
	.pace-text {
		font-size: var(--text-small);
		line-height: 1.35;
		color: var(--color-text-secondary);
	}

	/* ── Plans reference grid ────────────────────────────────────────────── */
	/* Always three columns (one per category). Type stays the same size at
	   every width rather than dropping columns — cramped is acceptable, hidden is
	   not. Rows are as tall as their words (owner, 2026-12-04: no 48px floor, no
	   equal-height rows); cells in one row still share that row's height, so a
	   two-line name never knocks its neighbours out of line. */
	.plan-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		grid-template-rows: auto;
		/* Each name's tap box takes half of each gap (PlanPeekLink), and 12px between the rows
		   is what brings a one-line name's box past 44px without making its cell taller. */
		gap: var(--space-3) var(--space-2);
		margin-top: var(--space-2);
	}
	.plan-cat {
		margin: 0 0 var(--space-1);
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		text-align: center;
		color: var(--color-accent);
	}
	/* Names only (owner ruling): descriptions here were a wall of text new players skipped. A
	   plan's summary opens from its name instead (PlanPeekLink), and the preparation page shows
	   it at the moment of choosing. Each name sits on a thin rule, so the twelve read as a grid,
	   not twelve paragraphs. The cell is positioned: the name's tap box fills it. */
	.plan-item {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-2) var(--space-1);
		text-align: center;
		text-wrap: balance;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--text-small);
		line-height: 1.25;
		color: var(--color-text);
	}

	/* ── Type lists (Assets tab; the three tracks on Rankings) ───────────── */
	/* One line each: the leading mark, the name in small capitals, then its description. The
	   rows are one grid, so the descriptions line up. The glyph keeps AssetTypeIcon's own
	   ink — that is how it renders in the picker rows this is teaching. On Rankings the
	   leading mark is the track's code, in the tiles' own .track-code style. */
	.type-list {
		display: grid;
		grid-template-columns: auto auto 1fr;
		column-gap: var(--space-2);
		list-style: none;
		margin: var(--space-1) 0 var(--space-3);
		padding: 0;
	}
	.type-row {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
		align-items: center;
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}
	.type-desc {
		font-size: var(--text-small);
		line-height: 1.3;
		color: var(--color-text-secondary);
	}

	/* ── Example asset card (Assets tab) ─────────────────────────────────── */
	.ex-card {
		max-width: 340px;
		margin: 0 auto;
	}
	/* The legend under it: the card's marks in the card's order, then the crown and the
	   tear, which sit inside an open card. Each mark takes the colour the card gives it. */
	.legend {
		list-style: none;
		margin: var(--space-3) 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: var(--text-small);
		line-height: 1.45;
		color: var(--color-text-secondary);
	}
	.leg-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.leg-mark {
		flex: none;
		display: inline-flex;
		align-items: center;
		min-width: 20px;
		justify-content: center;
	}
	.leg-star {
		color: var(--color-accent);
	}
	.leg-die {
		color: var(--color-leveraged);
	}
	.leg-eye {
		color: var(--color-text-secondary);
	}
	.leg-count {
		gap: var(--space-1);
		font-size: var(--text-label);
		color: var(--color-text);
	}
	.leg-note {
		display: inline-flex;
		width: 16px;
		height: 16px;
	}
	.leg-note :global(svg) {
		width: 100%;
		height: 100%;
	}
	/* A torn marginalia, drawn as the piece draws it: faint words with a red line
	   through them. */
	.leg-tear {
		text-decoration: line-through;
		text-decoration-color: var(--color-danger-muted);
		color: var(--color-text-faint);
		font-size: var(--text-label);
	}

	/* ── Feedback row ────────────────────────────────────────────────────── */
	/* At the end of each tab's content: a rule, then the question at the left (it wraps
	   onto two lines) and the main button at the right. The button is the main one: it
	   is the one thing in Help you can act on. */
	.feedback {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-top: var(--space-5);
		padding-top: var(--space-3);
		border-top: 1px solid var(--color-border);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.feedback-text {
		flex: 1 1 auto;
		min-width: 0;
	}
	.feedback .action-btn {
		flex: none;
		align-self: center;
	}
</style>
