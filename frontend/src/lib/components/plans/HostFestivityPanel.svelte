<!-- HostFestivityPanel.svelte
  Prep + resolve UI for Host Festivity (Tier 3, Esteem, delay 6).

  There are no phases or turns. While the plan is resolving, the event is one
  open stretch of socializing: guests roll/opt-out and pick a make/mar option,
  the host takes their extra makes (their spoils — one for hosting, one per
  guest who marred or opted out), and successful guests inflict mars on the
  host. The only ordering rule is that a single roll-and-choice must conclude
  before the next action starts. The host winds the event down (End the event)
  once everything is settled.

  Each guest creates their own dice roll via /guest-roll. The active roll is
  surfaced through the parent's <DiceRollPanel> using the standard
  activeRoll/rollOutcome props. Once the roll resolves, the guest submits a
  make/mar choice through /guest-choice (or /challenge-duel for duels).

  This panel is a dispatcher. Role-specific UI lives in `festivity/`: PrepForm,
  GuestList, ChallengeBanner, SocializingTurn, InsistFlow, HostChoosing. The
  parent owns the `fest` derivation, the active-roll-fallback fetch, and the WS
  subscription; children get slices + `onPlansChanged`.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import './planPanel.css';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { endFestivity, getRoll, type DiceRoll } from '#lib/api/index.js';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import { parseResolutionData, planActors, resolutionActorID } from './shared';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { whileYouWaitHeading } from '#lib/stepHeading.js';
	import { FESTIVITY_LABEL } from '#lib/plans/stepLabels/host_festivity.js';

	import PrepForm from './festivity/PrepForm.svelte';
	import Buffet, { type BuffetTab } from './shared/Buffet.svelte';
	import GuestList from './festivity/GuestList.svelte';
	import ChallengeBanner from './festivity/ChallengeBanner.svelte';
	import SocializingTurn from './festivity/SocializingTurn.svelte';
	import InsistFlow from './festivity/InsistFlow.svelte';
	import HostChoosing from './festivity/HostChoosing.svelte';
	import HostPendingMar from './festivity/HostPendingMar.svelte';
	import {
		festivityEndable,
		earnedHostMakes,
		centeredPeers,
		type FestRes,
		MAKE_OPTS,
		MAR_OPTS,
		MAKE_ALWAYS,
		MAR_ALWAYS,
		OPT_OUT_EFFECT,
		refusalOf,
	} from './festivity/options';

	// Tabs for the shared read-only buffet reference (make / mar / opt-out).
	const buffetTabs: BuffetTab[] = [
		{ key: 'make', label: 'Make', always: MAKE_ALWAYS, intro: 'Plus, choose one:', opts: MAKE_OPTS },
		{ key: 'mar', label: 'Mar', always: MAR_ALWAYS, intro: 'Plus, choose one:', opts: MAR_OPTS },
		{ key: 'opt', label: 'Opt out', always: OPT_OUT_EFFECT },
	];

	import { viewerOf, type PlanPanelProps } from './types';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import AsPlayer from './shared/AsPlayer.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const plans = $derived(ctx.plans);
	const rollOutcome = $derived(ctx.rollOutcome);
	const activeRoll = $derived(ctx.activeRoll);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// ── Resolve: parse resolution_data ───────────────────────────────────────
	// Every player at the table is a guest (the roster is fixed once a game
	// starts), so the guest list is derived from `players`, not stored in
	// resolution_data.
	const fest = $derived.by<FestRes>(() => {
		const f = parseResolutionData(plan).festivity ?? {};
		const stillPausedOn = (duelID: number | null) =>
			duelID != null && plans.find((p) => p.id === duelID)?.status === 'resolved' ? null : duelID;
		return {
			guests: players.map((p) => p.id),
			outcomes: f.outcomes ?? {},
			guestMakes: f.guest_makes ?? {},
			guestMars: f.guest_mars ?? {},
			hostMakesTaken: f.host_makes_taken ?? [],
			guestRollIDs: f.guest_roll_ids ?? {},
			guestIOUs: f.guest_ious ?? [],
			hostMarInsists: f.host_mar_insists ?? [],
			unchosenHostMars: f.unchosen_host_mars ?? [],
			acceptDuels: f.accept_duels ?? [],
			// A duel that has resolved no longer pauses the table, whatever the festivity still
			// names: the server ignores it (hfRefusePaused clears it on the next request), and a
			// festivity the duel's hand-off never reached (hfFestivityAfterDuel) would otherwise
			// hide End with nobody able to clear it.
			pendingDuelPlanID: stillPausedOn(f.pending_duel_plan_id ?? null),
			pendingChallenge: f.pending_challenge ?? null,
			centeredAssetIDs: f.centered_asset_ids ?? [],
			centeredDrafts: f.centered_drafts ?? [],
			availability: f.availability,
		};
	});
	// Peers waiting in the centre — introduced drafts and disagreement peers
	// alike. Players see one list; the distinction is a storage detail.
	const centered = $derived(centeredPeers(fest, assets));

	// The event is open while the plan is resolving; it ends when the host winds
	// it down. No phases.
	const isResolving = $derived(plan?.status === 'resolving');

	const meKey = $derived(currentPlayerID == null ? '' : String(currentPlayerID));
	const amHost = $derived(plan != null && currentPlayerID === plan.preparer_id);
	// A Make Demands perform_steps winner drives the host's resolution steps —
	// taking an earned make, answering an insisted mar — in the host's stead and
	// the host is locked out of them (the server's requireResolutionActor). So is
	// ending the event (a step too, owner ruling 2026-11-04). Mirrors the server:
	// with a winner it is ONLY the winner, never the host as well.
	const viewerID = $derived(viewerOf(ctx));
	const iAmGuest = $derived(currentPlayerID != null && fest.guests.includes(currentPlayerID));
	const myOutcome = $derived(meKey ? (fest.outcomes[meKey] ?? null) : null);
	const myRollID = $derived(meKey ? (fest.guestRollIDs[meKey] ?? null) : null);

	const mustAccept = $derived(currentPlayerID != null && fest.acceptDuels.includes(currentPlayerID));

	// A guest who has rolled but not yet recorded an outcome holds a
	// roll-and-choice in progress; it must conclude before anyone else may act.
	const activeRollerID = $derived.by<number | null>(() => {
		for (const id of fest.guests) {
			const k = String(id);
			if (k in fest.guestRollIDs && !(k in fest.outcomes)) return id;
		}
		return null;
	});
	const blockedByOtherRoll = $derived(activeRollerID != null && activeRollerID !== currentPlayerID);

	// An insisted mar the host (or their stand-in) hasn't chosen pauses the event:
	// guests can't roll, opt out, insist or challenge until it is chosen (RULINGS,
	// Host Festivity; the server's hfRefuseMarOwed). A guest finishing a roll they
	// began before the insist is exempt, as on the server.
	const hostMarOwedBy = $derived(
		plan != null && fest.unchosenHostMars.length > 0 ? resolutionActorID(plan, plans) : null,
	);

	// ── Action gates ─────────────────────────────────────────────────────────
	// Extra makes the host has earned but not yet taken.
	const hostMakesLeft = $derived(
		plan == null ? 0 : earnedHostMakes(fest, plan.preparer_id) - fest.hostMakesTaken.length,
	);
	// The moves of one player (an earned make, a pending mar, a hold over the host, ending the
	// event): which of them the server would accept for `id` now. The body draws them for the player
	// the screen is drawn AS (a copy of the first waiting guest has none of the host's); a viewer
	// inside a copy gets their OWN below it, live, under "While you wait" (round 16, R16OwnMove).
	function movesFor(id: number | null, own = false) {
		const stepActor = plan != null && id != null && id === resolutionActorID(plan, plans);
		const blocked = activeRollerID != null && activeRollerID !== id;
		return {
			isHost: plan != null && id === plan.preparer_id,
			/** The viewer's own controls, not a watcher's copy of someone's: what they type is saved. */
			live: own || !ctx.copy,
			/** The introduced peer goes to someone other than `id`, the player these moves are worked
			 *  out for (not `currentPlayerID`: below a copy that is the watched player, not the viewer),
			 *  so its naming box reads "the new peer asset…", not "your". */
			peerForOther: plan != null && planActors(plan, plans).recipientID !== id,
			stepActor,
			blocked,
			makes: isResolving && stepActor && hostMakesLeft > 0 && !fest.pendingChallenge && !(own && blocked),
			mar: isResolving && stepActor && !fest.pendingChallenge && fest.unchosenHostMars.length > 0 && !(own && blocked),
			iou:
				isResolving &&
				id != null &&
				fest.guestIOUs.includes(id) &&
				!fest.pendingChallenge &&
				!blocked &&
				hostMarOwedBy == null,
		};
	}
	const actorMoves = $derived(movesFor(currentPlayerID));
	// The viewer's own moves are optional, so they are drawn only while the server would accept them
	// (not while a guest's roll is open): the actor's own screen keeps its wait line.
	const ownMoves = $derived(ctx.copy ? movesFor(viewerID, true) : null);
	const ownHasMoves = $derived(ownMoves != null && (ownMoves.makes || ownMoves.mar || ownMoves.iou));
	// Ending the event is NOT an optional move (owner, 2026-12-03, amending the 2026-12-02 edge ruling). The
	// server accepts it only once every guest has settled (`festivityEndable`) and no duel challenge or
	// nested duel pauses the table (hfRefusePaused), and from then on the game waits on the host alone
	// (or the Make Demands winner in their stead). So it is the step's main button, in the body, drawn for
	// the player the screen is drawn AS: live on their own screen, and grey and inert in a watcher's copy
	// of it, like every actor button there. It never sits under "While you wait".
	const drawnStepActor = $derived(
		plan != null && currentPlayerID != null && currentPlayerID === resolutionActorID(plan, plans),
	);
	// Whether the host may now wind the event down.
	const endable = $derived(plan != null && festivityEndable(fest));
	const endOpen = $derived(endable && !fest.pendingChallenge && fest.pendingDuelPlanID == null);
	// Drawn for whoever may end it: the host, or the Make Demands winner in their stead.
	const showEnd = $derived(isResolving && drawnStepActor && endOpen);
	// The heading over the viewer's own moves below a copy: the festivity, as it would read if the game
	// waited on them (the step's own label, lib/plans/stepLabels/host_festivity.ts).
	const ownHeading = whileYouWaitHeading(FESTIVITY_LABEL);

	// ── Active roll outcome (fallback fetch) ─────────────────────────────────
	// If our own roll has resolved but the parent's activeRoll is gone (e.g. it
	// was cleared), fetch the roll once to recover the outcome.
	let fetchedRollOutcome = $state<'make' | 'mar' | null>(null);
	let fetchedForRollID = $state<number | null>(null);
	$effect(() => {
		const haveOwnActive = activeRoll && myRollID != null && activeRoll.id === myRollID;
		if (haveOwnActive) {
			fetchedRollOutcome = rollOutcome ?? null;
			fetchedForRollID = myRollID;
			return;
		}
		if (myRollID != null && myOutcome == null && fetchedForRollID !== myRollID) {
			fetchedForRollID = myRollID;
			getRoll(myRollID)
				.then((r: { roll: DiceRoll }) => {
					fetchedRollOutcome = r.roll.outcome ?? null;
				})
				.catch(() => {
					fetchedRollOutcome = null;
				});
		}
	});
	const myEffectiveOutcome = $derived<'make' | 'mar' | null>(
		(activeRoll && myRollID != null && activeRoll.id === myRollID ? rollOutcome : fetchedRollOutcome) ?? null,
	);

	// ── Live refresh ─────────────────────────────────────────────────────────
	function onFestEvent(e: Event) {
		const d = (e as CustomEvent<{ plan_id: number }>).detail;
		if (plan && d?.plan_id === plan.id) onPlansChanged();
	}
	useWindowEvents(
		[
			'festivity.guest_rolled',
			'festivity.guest_chose',
			'festivity.host_chose',
			'festivity.insist_host_mar',
			'festivity.updated',
			'festivity.challenge_issued',
			'festivity.challenge_declined',
			'festivity.duel_triggered',
		],
		onFestEvent,
	);

	// ── End the event (host) ─────────────────────────────────────────────────
	let endBusy = $state(false);
	let endError = $state('');
	async function onEndEvent() {
		// A copy's controls are the drawn-as player's, not the viewer's: copyGuard blocks them, and this is the
		// panel's own guard behind it (copyGuard.ts header). End is the first commit button in a copy.
		if (!plan || endBusy || ctx.copy) return;
		endBusy = true;
		endError = '';
		try {
			await endFestivity(plan.id);
			onPlansChanged();
		} catch (e) {
			endError = e instanceof Error ? e.message : 'Could not end the event.';
		} finally {
			endBusy = false;
		}
	}
</script>

{#snippet movesBlock(m: ReturnType<typeof movesFor>)}
	{#if m.makes}
		<HostChoosing
			plan={plan!}
			plans={ctx.plans}
			{fest}
			{players}
			{assets}
			amHost={m.isHost}
			peerForOther={m.peerForOther}
			saveTyped={m.live}
			blockedByOtherRoll={m.blocked}
			{activeRollerID}
			{onPlansChanged}
		/>
	{/if}
	{#if m.mar}
		<HostPendingMar
			plan={plan!}
			{players}
			{assets}
			saveTyped={m.live}
			blockedByOtherRoll={m.blocked}
			{activeRollerID}
			unchosenHostMars={fest.unchosenHostMars}
			breakRefusal={refusalOf(fest, 'break_self', plan?.preparer_id ?? null)}
			{onPlansChanged}
		/>
	{/if}
	{#if m.iou}
		<div class="choices-section">
			<p class="choices-header">Your hold over the host</p>
			<InsistFlow plan={plan!} {onPlansChanged} />
		</div>
	{/if}
{/snippet}

{#snippet endBlock()}
	<!-- The step's main button, drawn only once the server would accept it (a step of the host's, not an optional
	     move: 2026-12-03 amendment): a primary button, then its note. -->
	<div class="plan-form">
		{#if endError}<ErrorText message={endError} variant="panel" />{/if}
		<button class="action-btn primary" onclick={onEndEvent} disabled={endBusy}>
			{endBusy ? '…' : 'End the event'}
		</button>
		<EndsNote text="This is the last step: Host Festivity resolves when you end the event." />
		{#if hostMakesLeft > 0}
			<p class="choices-note muted">
				Ending now forfeits <PlayerName {players} id={plan!.preparer_id} reader possessive />
				{hostMakesLeft} unclaimed {hostMakesLeft === 1 ? 'Make' : 'Makes'}.
			</p>
		{/if}
	</div>
{/snippet}

{#if mode === 'prep'}
	<PrepForm {ctx} />
{:else if plan}
	<ResolvingCard {plan} {players}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} onPlansChanged={ctx.onPlansChanged} />

		<!-- The event's groups, with a bigger gap between them than inside one. -->
		<div class="step-groups">
			{#if isResolving}
				<p class="ft-prompt">
					{#if amHost}
						As host: Introduce the event in the chat. Where is it taking place, and what kind of event is it?
					{:else}
						Make your entrance in chat, socialize, and roll for a Make — but risk a Mar!
					{/if}
				</p>
				<Buffet tabs={buffetTabs} />
			{/if}

			<GuestList {plan} {fest} {players} {currentPlayerID} />

			{#if fest.pendingChallenge}
				<ChallengeBanner
					planID={plan.id}
					challenge={fest.pendingChallenge}
					{players}
					{currentPlayerID}
					{mustAccept}
					{onPlansChanged}
				/>
			{/if}

			<!-- Your move(s): each control appears only for the player who can use it.
			     The host's own moves (the earned makes, a pending mar, ending the event) are
			     live whoever the game waits on, so inside a watcher's copy they step out
			     of it: data-watching='off' keeps them out of the fade (app.css). -->
			{#if isResolving && iAmGuest && !amHost && !fest.pendingChallenge && myOutcome == null}
				<SocializingTurn
					{plan}
					{fest}
					{players}
					{assets}
					{currentPlayerID}
					{ctx}
					{myRollID}
					{myEffectiveOutcome}
					{blockedByOtherRoll}
					{activeRollerID}
					{hostMarOwedBy}
					{onPlansChanged}
				/>
			{/if}

			{@render movesBlock(actorMoves)}

			{#if centered.length > 0}
				<div class="choices-section">
					<p class="choices-header">Peers who may join a retinue</p>
					<ul class="choices-note">
						{#each centered as peer, i (i)}
							<li><AssetName name={peer.name} id={peer.id} /></li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if showEnd}
				{@render endBlock()}
			{:else if !isResolving}
				<p class="choices-applied">The festivity has wound down.</p>
			{/if}

			<!-- The viewer's own optional moves, BELOW the whole copy under "While you wait", live and in
			     normal colours (round 16, R16OwnMove): only inside a copy, and only what the server would
			     accept (a waitee's own screen has them in place, above). No move, no block: never an empty
			     "While you wait". -->
			{#if ctx.copy && ownHasMoves}
				<!-- The global centring rule reads .own-moves (shared/actionButton.css): rename both. -->
				<div data-watching="off" class="own-moves">
					<StepHeading heading={ownHeading} />
					{#if ownMoves}
						<!-- Drawn as the viewer, not as the player the copy is of (AsPlayer). -->
						<AsPlayer playerID={viewerID}>{@render movesBlock(ownMoves)}</AsPlayer>
					{/if}
				</div>
			{/if}
		</div>
	</ResolvingCard>
{/if}

<style>
	/* The viewer's own moves below a copy: the heading, then the move, with a step's own gap. */
	.own-moves {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
