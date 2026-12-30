<!-- MakeWarPanel.svelte
  Prep + full lifecycle UI for Make War (Tier 3, Power, variable delay).

  A Make War plan creates a `war` row and a simultaneous delay reveal at prep
  time. The plan itself sits at row 0 (pending) until the reveal closes; then
  it advances to the rolled row, where "Begin resolution" auto-resolves it
  in one step (no extra prompts) and the follow scene takes over. The war
  persists across rows and ends only via peace or full surrender — so the
  cost-of-battle picker, peace flow, and surrender-claim UI must remain
  visible long after the plan itself has resolved.

  This panel is a dispatcher. The actual phase-specific UI lives in
  `war/`: PrepForm, DelayReveal, WarStatus, CostOfBattle, PeaceFlow,
  SurrenderClaims. The parent owns the war-state fetch and refresh
  lifecycle; children receive a slice + `onChanged` callback that re-fetches.

  It draws no card and no title of its own. The war is named where it is
  reached: by its band at the top of Play, by the title of the sheet the band
  opens, or by `war/WarName` where neither is on screen. What the declarer wrote
  is a finished-step line, as in every other plan, and the rest is the war's own
  steps in the order a player has to act on them. The open step's heading is the
  page's (MainEventView), so there is exactly one.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import './planPanel.css';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { TABLE_RESYNCED, WAR_EVENTS } from '#lib/sync/ws.js';
	import { retryOnce } from '#lib/sync/retryOnce.js';
	import { ApiError, getWarState, type WarStateResponse, type WarParticipantInfo } from '#lib/api/index.js';
	import { warCanExist, warIsLater, choosesElsewhere, warOnScreen, warPanelHidden } from '#lib/war/warGate.js';
	import { useSettledInPlay } from './war/sheetContext';
	import { useHandOffIdle, useLandRead } from '#lib/sync/handOffContext.js';
	import { inSendOrder } from '#lib/sync/handOff.js';
	import { parseResolutionData, finaleSlotSpent } from './shared';
	import QuotedText from './shared/QuotedText.svelte';
	import OwnSettled from './shared/OwnSettled.svelte';
	import AsPlayer from './shared/AsPlayer.svelte';

	import PrepForm from './war/PrepForm.svelte';
	import DelayReveal from './war/DelayReveal.svelte';
	import WarStatus from './war/WarStatus.svelte';
	import CostOfBattle from './war/CostOfBattle.svelte';
	import PeaceFlow from './war/PeaceFlow.svelte';
	import SurrenderClaims from './war/SurrenderClaims.svelte';
	import WarJoin from './war/WarJoin.svelte';
	import WithdrawPeace from './war/WithdrawPeace.svelte';

	import type { PlanPanelProps } from './types';
	import { warViewerView } from '#lib/war/warViewer.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { whileYouWaitHeading } from '#lib/table/stepHeading.js';
	import { PEACE_TERMS_LABEL, WAR_JOIN_LABEL } from '#lib/plans/stepLabels/make_war.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';
	import { warStepKey } from '#lib/war/warStep.js';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);

	// Make War uses a single "war view" for the resolving plan, the
	// pre-row delay reveal, and the war drawer — anything that isn't
	// the prep form. The branches differ only in which sub-component
	// (DelayReveal vs WarStatus etc.) self-shows based on war state.
	const isWarView = $derived(mode !== 'prep');

	// ── War-mode state ───────────────────────────────────────────────────────
	// Starts from the page's own list of wars when it holds this one: the panel is drawn whole in the frame
	// it opens in, where a first read of its own would leave the casus belli alone on screen until it
	// answers. That read still runs, and brings it up to date.
	let war = $state<WarStateResponse | null>(
		untrack(() => ctx.wars?.find((w) => w.origin_plan_id === plan?.id) ?? null),
	);
	let warError = $state('');
	// What the panel's own controls report (a payment, a peace vote, a claim), drawn in the copy part and
	// cleared when the copy moves on, as the remount used to, or once this player's own part in the war
	// does (#lib/war/warStep). The viewer's own move reports apart (`ownError`), beside that move, so a
	// refused Join is never drawn inside the next payer's copy.
	const actionLine = new StepLine(() => warStepKey(war, ctx.currentPlayerID));
	let ownError = $state('');

	// The delay vote reads its reveal, and with no connection says what this panel's read says: only its line
	// is drawn, beside its button (docs/style/errors.md, rule 1).
	let delayVote = $state<ReturnType<typeof DelayReveal> | null>(null);
	const warLine = $derived(delayVote?.speaksFor(warError) ? '' : warError);

	const planMW = $derived(plan ? (parseResolutionData(plan).make_war ?? {}) : {});
	const delayRevealID = $derived(planMW.delay_reveal_id ?? null);
	// The war's row is created in the same step that writes its id here (OnPrepare),
	// so until the id is on the plan there is nothing for war-state to find.
	const warID = $derived(planMW.war_id ?? null);

	// Delay-reveal threshold inputs. The slot at stake is the DECLARER's — a
	// collapse onto row 13 spends theirs, whoever else submitted a high face.
	const preparerSlotSpent = $derived(plan ? finaleSlotSpent(ctx.plans, plan.preparer_id) : false);

	const warReads = inSendOrder(useLandRead());
	const handOffIdle = useHandOffIdle();
	// A failed read is asked again once, a moment later, counted from the last success or the last outside
	// reason to read (lib/sync/retryOnce); after that the next war event, step change or resync reads it anyway.
	const retry = retryOnce(() => void refreshWar(true), 3000);
	onDestroy(() => retry.destroy());
	// How many times the page's war has been put on screen in place of this panel's own (below). A read sent
	// before that is older than what is drawn, and is dropped when it answers, whatever it answers: a
	// failure of it too, which would put up an error over a war that is drawn right.
	let swaps = 0;
	/** Reads sent, and the newest of them that failed. An older one, still out, may land its war after that
	 *  failure (`failed`), and leaves the retry waiting. */
	let asked = 0;
	let lost = 0;
	async function refreshWar(isRetry = false) {
		if (!isRetry) retry.fresh();
		if (!plan) return;
		// Don't ask for a war that cannot exist yet: the server's 404 is the right
		// answer, but the browser prints a console error for every 4xx, so a normal
		// state looked like a fault. See lib/war/warGate.ts (warCanExist).
		if (!warCanExist(plan)) {
			war = null;
			warError = '';
			return;
		}
		const landRead = warReads();
		const mine = ++asked;
		const sentAt = swaps;
		const heard = ctx.warsReadAhead;
		// Older than what has been put on screen since, whatever it answers.
		const older = () => sentAt !== swaps || heard !== ctx.warsReadAhead;
		try {
			const next = await getWarState(plan.id);
			if (older()) return;
			// A read that ends the war hides this panel, which may have to wait for the row state
			// (lib/sync/handOff).
			const hides = war != null && !warPanelHidden(plan, war) && warPanelHidden(plan, next);
			landRead({
				war: true,
				endsWar: hides ? warOnScreen(war!, ctx.wars) : undefined,
				dropsClaims: hides ? war!.open_claims.map((c) => c.id) : undefined,
				keepsPlace: hides && choosesElsewhere([war!], ctx.wars ?? [], viewerID),
				apply: () => {
					// Held by the hand-off, a read can be overtaken while it waits.
					if (older()) return;
					war = next;
					warError = '';
					if (mine > lost) retry.succeeded();
				},
			});
		} catch (e) {
			// A read older than the war on screen says nothing about it by failing either.
			if (older()) return;
			// A 404 is an answer (there is no war); anything else is none, and leaves an older read free.
			const none = e instanceof ApiError && e.status === 404;
			if (!none) lost = Math.max(lost, mine);
			landRead({
				war: true,
				failed: !none,
				apply: () => {
					if (older()) return;
					// 404 just means the war row hasn't been created yet — fine.
					// Checked on the status, not the message: this used to test
					// /no war/i against the server's prose, and the server already has
					// two wordings for it (plan_make_war.go, wars.go). A third that
					// didn't happen to contain "no war" would have started showing a
					// spurious error here.
					if (none) {
						war = null;
						return;
					}
					// Any other failure keeps the war on screen (a re-read that fails must not blank the panel
					// or the viewer's pick drawn from it), says so, and asks again.
					warError = e instanceof Error ? e.message : 'Could not load war state';
					retry.failed();
				},
			});
		}
	}

	// A move of this player's own: read the war, and stay busy until the page draws the step the move made,
	// which may be waiting for the wars (lib/sync/handOff.ts, `idle`).
	async function moved() {
		await refreshWar();
		await handOffIdle();
	}

	// A move refused for what was sent (a 400: a join that no longer pays each opponent) may mean the war,
	// or what the move would have spent, moved on without this page: read both again. The assets come with
	// the plans. A move that left the page behind loads the whole table instead (#lib/plans/stepError),
	// and that load reads the war too (TABLE_RESYNCED, below).
	function rereadWar() {
		void refreshWar(); // catches its own errors
		ctx.onPlansChanged();
	}

	// Whose copy this is, null on the viewer's own screen: what the copy part of the panel is keyed on.
	const copyOfKey = $derived(ctx.copy ? ctx.currentPlayerID : null);

	// A read made ahead of a move's frame, or by the page's resync, has just written the page's list: the
	// panel takes its war from there, in the frame that brings the move, where its own read would leave the
	// old war under the new heading until it answered.
	let seenAhead = untrack(() => ctx.warsReadAhead);
	$effect.pre(() => {
		const now = ctx.warsReadAhead;
		if (now === seenAhead) return;
		seenAhead = now;
		untrack(() => {
			const pageWar = ctx.wars?.find((w) => w.origin_plan_id === plan?.id);
			if (!pageWar) return;
			war = pageWar;
			warError = '';
			retry.succeeded();
		});
	});

	// What the remount of the whole panel used to do when whose copy it is changed, now that only the copy
	// part is rebuilt (copyOfKey): the war is read again. A socket that was away replays no events, so a
	// returning tab's panel only learns the step moved from this (and from the page's resync, below);
	// without it the next payer got "Your move" with no form. The war is kept, not emptied, so the viewer's
	// own move, drawn from it, keeps its pick. The page's list, read with the row state that moved the step,
	// is used when it is provably the later of the two (warIsLater): the panel's own read is still on its
	// way, and until it lands the heading would stand over the old war, with no Take button. Not otherwise:
	// the list can be the older. Whose copy it is also clears the copy's last error.
	let seenCopyOf = untrack(() => copyOfKey);
	$effect.pre(() => {
		const now = copyOfKey;
		if (now === seenCopyOf) return;
		seenCopyOf = now;
		untrack(() => {
			actionLine.text = '';
			const pageWar = ctx.wars?.find((w) => w.origin_plan_id === plan?.id);
			if (pageWar && war && warIsLater(pageWar, war)) {
				war = pageWar;
				swaps++;
			}
			void refreshWar(); // catches its own errors
		});
	});

	// The page's resync too: the same player may still be the one waited on while the war changed under
	// them (a peace vote now theirs, a join they never heard of), which no change of copy tells the panel.
	useWindowEvents([...WAR_EVENTS, TABLE_RESYNCED], () => {
		void refreshWar(); /* catches its own errors */
	});

	// Fetch on mount and whenever the plan, or the war id on it, changes. The id
	// is part of the key because a plan can be shown a moment before its
	// resolution_data carries it, and that arrival is what makes the fetch worth
	// making.
	// Plain `let`: nothing renders it, and writing a $state inside the effect that
	// reads it would re-run the effect once.
	let lastKey: string | null = null;
	$effect(() => {
		if (!isWarView || !plan) return;
		const key = `${plan.id}:${warID ?? ''}`;
		if (key !== lastKey) {
			lastKey = key;
			void refreshWar(); // catches its own errors
		}
	});

	// ── Derived participant views ────────────────────────────────────────────
	const myPart = $derived<WarParticipantInfo | null>(
		war && currentPlayerID != null ? (war.participants.find((p) => p.player_id === currentPlayerID) ?? null) : null,
	);
	const amParticipant = $derived(myPart != null);
	const amSurrendered = $derived(myPart?.surrendered_at_row != null);
	const amFullParticipant = $derived(myPart != null && !amSurrendered);

	const proposal = $derived(war?.open_proposal ?? null);
	const myClaims = $derived(war?.open_claims.filter((c) => c.claimant_id === currentPlayerID) ?? []);

	const revealParticipants = $derived(
		war?.participants.map((p) => ({
			player_id: p.player_id,
			name_id: p.player_id,
		})) ?? [],
	);

	// ── The real viewer, inside a watcher's copy ─────────────────────────────
	// A copy is drawn AS the first player the game waits on (`ctx.currentPlayerID`), so everything above
	// is that player's own screen. What belongs to the VIEWER (round 16) is decided from the viewer's own
	// payload in `warViewerView` and drawn beside the copy, in normal colours: their locked delay ballot,
	// their vote on a peace, the way into the war while the server would take it, and Withdraw on terms
	// they proposed.
	const viewerView = $derived(warViewerView(ctx, war, plan));
	const viewerID = $derived(viewerView.viewerID);
	const viewerSeats = $derived(viewerView.viewerSeats);
	const viewerVote = $derived(viewerView.viewerVote);
	const viewerMayJoin = $derived(viewerView.mayJoin);
	const viewerMayWithdraw = $derived(viewerView.mayWithdraw);

	// Nothing to show once the plan has resolved and the war has ended, unless
	// a surrender claim is still open (see warPanelHidden).
	const shouldHide = $derived(isWarView && warPanelHidden(plan, war));

	// A report from a control of the copy, kept only while that copy is the one drawn: the answer to a payment
	// can arrive after the step has moved on (the server sends the row state first), from a control that is
	// gone, and must not be drawn in the next payer's copy. A vote's or a withdrawal's report is also about
	// the `terms` tapped on, and is dropped once those are gone.
	const reportFor =
		(copyOf: number | null, terms: number | null = null) =>
		(msg: string) => {
			if (copyOf === copyOfKey && (terms == null || terms === war?.open_proposal?.id)) actionLine.text = msg;
		};
	const setOwnError = (msg: string) => {
		ownError = msg;
	};
	// Withdraw below the copy reports beside itself, and is about the `terms` tapped on like a vote.
	const reportOwnFor = (terms: number) => (msg: string) => {
		if (terms === war?.open_proposal?.id) ownError = msg;
	};

	// What the viewer's own Withdraw said about peace terms goes when they do: a rejection can land under
	// the proposer's finger, and "proposal is already resolved" would be left beside terms that are gone.
	// The copy part's line is filed under the terms too (#lib/war/warStep).
	const termsID = $derived(war?.open_proposal?.id ?? null);
	let seenTermsID = untrack(() => termsID);
	$effect.pre(() => {
		const now = termsID;
		if (now === seenTermsID) return;
		const gone = seenTermsID != null;
		seenTermsID = now;
		if (!gone) return;
		untrack(() => (ownError = ''));
	});

	// In a war's sheet while the play area is settling this war (a cost, a vote or a
	// claim is holding up the row): those forms stay in the play area, and the sheet
	// says so. See war/sheetContext.ts.
	const settledInPlay = useSettledInPlay();
	const holdsRow = $derived(
		war != null &&
			(war.status === 'ended'
				? war.open_claims.length > 0
				: (war.outstanding_costs.length > 0 && !war.waits_on_older_war) || war.open_proposal != null),
	);
	const pointToPlay = $derived(settledInPlay() && holdsRow);

	// What the declarer wrote: the casus belli, shown as the quote the war is about.
	const notes = $derived((plan?.preparation_notes ?? '').trim());
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan && !shouldHide}
	<div class="plan-panel resolving">
		<!-- A copy is drawn fresh when whose copy it is changes (the first payer pays, the next is drawn): a
		     copy keeps nothing of the last payer. The viewer's own move below the copy is outside this, so
		     it stays through the change with its pick and its half-filled payment (it re-checks them
		     itself: WarJoin). A live screen's key never changes. -->
		{#key copyOfKey}
			<!-- The casus belli is what every step of the war is about, for as long as it lasts, and the
		     step heading is drawn above this panel by the page. So it is the centred quote under a
		     small label, like the decree and the rumor, never a finished line (which sits above
		     the heading): owner ruling, 2026-11-30 (docs/style/components/play-steps.md "Play steps"). -->
			{#if notes}
				<QuotedText text={notes}>
					{#snippet label()}<PlayerName {players} id={plan.preparer_id} />'s casus belli{/snippet}
				</QuotedText>
			{/if}
			{#if warLine}<ErrorText message={warLine} variant="panel" />{/if}
			{#if actionLine.text}<ErrorText message={actionLine.text} variant="panel" />{/if}

			{#if war && delayRevealID != null && plan.row_number == null && war.status === 'active'}
				<DelayReveal
					bind:this={delayVote}
					{delayRevealID}
					{currentPlayerID}
					{amParticipant}
					{revealParticipants}
					currentRow={ctx.currentRow}
					endingMode={ctx.endingMode}
					slotSpent={preparerSlotSpent}
					{players}
					preparerID={plan.preparer_id}
					{viewerSeats}
				/>
			{/if}

			<!-- Order is by what the viewer has to DO, not by what the war is. The
		     panel is the whole play area while a cost of battle or surrender
		     claim blocks the row, and on a phone the Sides block alone is most of a
		     screen — Accept / Reject and the payment form used to sit below it, out
		     of sight. Sides (review, joining) goes last. -->
			{#if pointToPlay}
				<p class="holds-row">This war is holding up the row. Close this sheet to settle it in the play area.</p>
			{/if}

			{#if proposal && !pointToPlay}
				<PeaceFlow
					{proposal}
					planID={plan.id}
					{players}
					{currentPlayerID}
					{amFullParticipant}
					waitsOnOlder={war?.waits_on_older_war ?? false}
					onChanged={moved}
					{rereadWar}
					setError={reportFor(copyOfKey, proposal.id)}
				/>
			{/if}

			{#if viewerVote && !pointToPlay}
				<OwnSettled>You voted: {viewerVote.accepted ? 'accept' : 'reject'}.</OwnSettled>
			{/if}

			{#if myClaims.length > 0 && !pointToPlay}
				<SurrenderClaims
					claims={myClaims}
					planID={plan.id}
					{players}
					{assets}
					onChanged={moved}
					{rereadWar}
					setError={reportFor(copyOfKey)}
				/>
			{/if}

			{#if war}
				<CostOfBattle
					{war}
					planID={plan.id}
					{players}
					{assets}
					{currentPlayerID}
					{amFullParticipant}
					settledInPlay={pointToPlay}
					onChanged={moved}
					{rereadWar}
					setError={reportFor(copyOfKey)}
				/>

				<WarStatus
					{war}
					{plan}
					{players}
					{assets}
					{currentPlayerID}
					{amParticipant}
					begun={plan.row_number != null}
					settledInPlay={pointToPlay}
					onChanged={moved}
					{rereadWar}
					setError={reportFor(copyOfKey)}
				/>
			{/if}
		{/key}

		<!-- The viewer's own optional move, BELOW the whole copy under its own "While you wait" heading, live and in normal
		     colours (round 16, "an optional move of your own"): the way into the war, only while the server
		     would take it. The copy above is the first waiting player's screen, drawn as a participant, so it
		     has no way in of its own. -->
		{#if viewerMayJoin && war && plan}
			<div data-watching="off" class="own-moves">
				<!-- "While you wait" (owner, 2026-12-03: "Your move" read as the game waiting on the viewer),
				     then "Join a side", not the step's name: an outsider isn't in the step the copy is on
				     (owner, 2026-12-24). -->
				<StepHeading heading={whileYouWaitHeading(WAR_JOIN_LABEL)} />
				<!-- Drawn as the viewer, not as the player the copy is of (AsPlayer). -->
				<AsPlayer playerID={viewerID}>
					<WarJoin
						{war}
						{plan}
						{players}
						{assets}
						currentPlayerID={viewerID}
						begun={plan.row_number != null}
						onChanged={moved}
						{rereadWar}
						setError={setOwnError}
					/>
				</AsPlayer>
				{#if ownError}<ErrorText message={ownError} variant="panel" />{/if}
			</div>
		{/if}
		<!-- A proposer has already voted, so they watch a voter's copy: their Withdraw is here. Never drawn
		     beside the join, which is an outsider's. -->
		{#if viewerMayWithdraw && proposal}
			<div data-watching="off" class="own-moves">
				<StepHeading heading={whileYouWaitHeading(PEACE_TERMS_LABEL)} />
				<WithdrawPeace
					planID={plan.id}
					proposalID={proposal.id}
					onChanged={moved}
					{rereadWar}
					setError={reportOwnFor(proposal.id)}
				/>
				{#if ownError}<ErrorText message={ownError} variant="panel" />{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	.own-moves {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.holds-row {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}
</style>
