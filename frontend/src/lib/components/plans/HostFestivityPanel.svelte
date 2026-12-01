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
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import './planPanel.css';
	import { useWindowEvents } from '$lib/useWindowEvents';
	import {
		endFestivity,
		getRoll,
		type DiceRoll,
	} from '$lib/api';
	import ResolvingCard from './ResolvingCard.svelte';
	import TargetPlanDemandOverlay from './demand/TargetPlanDemandOverlay.svelte';
	import { parseResolutionData, resolutionActorID } from './shared';

	import PrepForm from './festivity/PrepForm.svelte';
	import Buffet, { type BuffetTab } from './shared/Buffet.svelte';
	import GuestList from './festivity/GuestList.svelte';
	import ChallengeBanner from './festivity/ChallengeBanner.svelte';
	import SocializingTurn from './festivity/SocializingTurn.svelte';
	import InsistFlow from './festivity/InsistFlow.svelte';
	import HostChoosing from './festivity/HostChoosing.svelte';
	import HostPendingMar from './festivity/HostPendingMar.svelte';
	import {
		festivityEndable, earnedHostMakes, centeredPeerNames, type FestRes,
		MAKE_OPTS, MAR_OPTS, MAKE_ALWAYS, MAR_ALWAYS, OPT_OUT_EFFECT,
	} from './festivity/options';

	// Tabs for the shared read-only buffet reference (make / mar / opt-out).
	const buffetTabs: BuffetTab[] = [
		{ key: 'make', label: 'Make', always: MAKE_ALWAYS, intro: 'Plus, choose one:', opts: MAKE_OPTS },
		{ key: 'mar', label: 'Mar', always: MAR_ALWAYS, intro: 'Plus, choose one:', opts: MAR_OPTS },
		{ key: 'opt', label: 'Opt out', always: OPT_OUT_EFFECT },
	];

	import type { PlanPanelProps } from './types';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';

	let { ctx, plan = null, mode }: PlanPanelProps = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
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
		return {
			guests: players.map(p => p.id),
			outcomes: f.outcomes ?? {},
			guestMakes: f.guest_makes ?? {},
			guestMars: f.guest_mars ?? {},
			hostMakesTaken: f.host_makes_taken ?? [],
			guestRollIDs: f.guest_roll_ids ?? {},
			guestIOUs: f.guest_ious ?? [],
			hostMarInsists: f.host_mar_insists ?? [],
			unchosenHostMars: f.unchosen_host_mars ?? [],
			acceptDuels: f.accept_duels ?? [],
			pendingDuelPlanID: f.pending_duel_plan_id ?? null,
			pendingChallenge: f.pending_challenge ?? null,
			centeredAssetIDs: f.centered_asset_ids ?? [],
			centeredDrafts: f.centered_drafts ?? [],
		};
	});
	// Peers waiting in the centre — introduced drafts and disagreement peers
	// alike. Players see one list; the distinction is a storage detail.
	const centeredNames = $derived(centeredPeerNames(fest, assets));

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
	const amStepActor = $derived(
		plan != null && currentPlayerID != null && currentPlayerID === resolutionActorID(plan, plans),
	);
	const iAmGuest = $derived(currentPlayerID != null && fest.guests.includes(currentPlayerID));
	const myOutcome = $derived(meKey ? fest.outcomes[meKey] ?? null : null);
	const myRollID = $derived(meKey ? fest.guestRollIDs[meKey] ?? null : null);
	const iHaveIOU = $derived(currentPlayerID != null && fest.guestIOUs.includes(currentPlayerID));

	function esteemRank(playerID: number | null): number {
		if (playerID == null) return 999;
		const r = rankings.find(x => x.category === 'esteem' && x.player_id === playerID);
		return r?.rank ?? 999;
	}

	const mustAccept = $derived(
		currentPlayerID != null && fest.acceptDuels.includes(currentPlayerID),
	);

	// Roll difficulty = the host's esteem status (6 − rank, min 1), the same for
	// every guest. Mirrors gamepkg.HostFestivityDifficulty so the button can show
	// it without a server round-trip.
	const difficulty = $derived(Math.max(6 - esteemRank(plan?.preparer_id ?? null), 1));

	// A guest who has rolled but not yet recorded an outcome holds a
	// roll-and-choice in progress; it must conclude before anyone else may act.
	const activeRollerID = $derived.by<number | null>(() => {
		for (const id of fest.guests) {
			const k = String(id);
			if (k in fest.guestRollIDs && !(k in fest.outcomes)) return id;
		}
		return null;
	});
	const blockedByOtherRoll = $derived(
		activeRollerID != null && activeRollerID !== currentPlayerID,
	);

	// An insisted mar the host (or their stand-in) hasn't chosen pauses the event:
	// guests can't roll, opt out, insist or challenge until it is chosen (RULINGS,
	// Host Festivity; the server's hfBlockWhileMarOwed). A guest finishing a roll they
	// began before the insist is exempt, as on the server.
	const hostMarOwedBy = $derived(
		plan != null && fest.unchosenHostMars.length > 0 ? resolutionActorID(plan, plans) : null,
	);

	// ── Action gates ─────────────────────────────────────────────────────────
	// Extra makes the host has earned but not yet taken.
	const hostMakesLeft = $derived(
		plan == null ? 0 : earnedHostMakes(fest, plan.preparer_id) - fest.hostMakesTaken.length,
	);
	// Whether the host may now wind the event down.
	const endable = $derived(plan != null && festivityEndable(fest));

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
				.then((r: { roll: DiceRoll }) => { fetchedRollOutcome = r.roll.outcome ?? null; })
				.catch(() => { fetchedRollOutcome = null; });
		}
	});
	const myEffectiveOutcome = $derived<'make' | 'mar' | null>(
		(activeRoll && myRollID != null && activeRoll.id === myRollID
			? rollOutcome
			: fetchedRollOutcome) ?? null,
	);

	// ── Live refresh ─────────────────────────────────────────────────────────
	function onFestEvent(e: Event) {
		const d = (e as CustomEvent<{ plan_id: number }>).detail;
		if (plan && d?.plan_id === plan.id) onPlansChanged();
	}
	useWindowEvents([
		'festivity.guest_rolled',
		'festivity.guest_chose',
		'festivity.host_chose',
		'festivity.insist_host_mar',
		'festivity.updated',
		'festivity.challenge_issued',
		'festivity.challenge_declined',
		'festivity.duel_triggered',
	], onFestEvent);

	// ── End the event (host) ─────────────────────────────────────────────────
	let endBusy = $state(false);
	let endError = $state('');
	async function onEndEvent() {
		if (!plan || endBusy) return;
		endBusy = true; endError = '';
		try { await endFestivity(plan.id); onPlansChanged(); }
		catch (e) { endError = e instanceof Error ? e.message : 'Could not end the event.'; }
		finally { endBusy = false; }
	}
</script>

{#if mode === 'prep'}
	<PrepForm {ctx} />

{:else if plan}
	<ResolvingCard {plan} {players}>
		<TargetPlanDemandOverlay {plan} {plans} {players} {assets} {currentPlayerID} />

		<!-- The event's groups, with a bigger gap between them than inside one. -->
		<div class="step-groups">
			{#if isResolving}
				<p class="ft-prompt">
					{#if amHost}
						As host: Introduce the event in the chat. Where is it taking place, and
						what kind of event is it?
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
					{players} {currentPlayerID} {mustAccept} {onPlansChanged}
				/>
			{/if}

			<!-- Your move(s): each control appears only for the player who can use it.
			     The host's own moves (the earned makes, a pending mar, ending the event) are
			     live whoever the game waits on, so inside a watcher's grey copy they step out
			     of it: data-watching='off' puts the normal colours back (app.css). -->
			{#if isResolving && iAmGuest && !amHost && !fest.pendingChallenge && myOutcome == null}
				<SocializingTurn
					{plan} {fest} {players} {assets} {currentPlayerID}
					{myRollID} {myEffectiveOutcome}
					{difficulty} {blockedByOtherRoll} {activeRollerID} {hostMarOwedBy} {onPlansChanged}
				/>
			{/if}

			{#if isResolving && amStepActor && hostMakesLeft > 0 && !fest.pendingChallenge}
				<div data-watching="off">
					<HostChoosing {plan} {fest} {players} {assets} {amHost} {blockedByOtherRoll} {activeRollerID} {onPlansChanged} />
				</div>
			{/if}

			{#if isResolving && amStepActor && !fest.pendingChallenge && fest.unchosenHostMars.length > 0}
				<div data-watching="off">
					<HostPendingMar
						{plan} {players} {assets} {amHost} {blockedByOtherRoll} {activeRollerID}
						unchosenHostMars={fest.unchosenHostMars}
						{onPlansChanged}
					/>
				</div>
			{/if}

			{#if isResolving && iHaveIOU && !fest.pendingChallenge && !blockedByOtherRoll && hostMarOwedBy == null}
				<div data-watching="off">
					<div class="choices-section">
						<p class="choices-header">Your hold over the host</p>
						<InsistFlow {plan} {onPlansChanged} />
					</div>
				</div>
			{/if}

			{#if centeredNames.length > 0}
				<div class="choices-section">
					<p class="choices-header">
						Peers who may join a retinue
					</p>
					<ul class="choices-note">
						{#each centeredNames as name, i (i)}
							<li><AssetName {name} /></li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if isResolving && amStepActor}
				<div data-watching="off">
					<div class="complete-section">
						{#if endError}<ErrorText message={endError} variant="panel" />{/if}
						<button
							class="action-btn primary"
							onclick={onEndEvent}
							disabled={endBusy || !endable}
							title={endable ? '' : 'Everyone must settle first: all guests chosen and all Mars inflicted.'}
						>
							{endBusy ? '…' : 'End the event'}
						</button>
						{#if endable}
							<EndsNote text="This is the last step: Host Festivity resolves when you end the event." />
						{:else}
							<p class="choices-note muted">You can end the event once every guest has settled: all guests chosen and all Mars inflicted.</p>
						{/if}
						{#if hostMakesLeft > 0}
							<p class="choices-note muted">
								Ending now forfeits {amHost ? 'your' : "the host's"} {hostMakesLeft} unclaimed {hostMakesLeft === 1 ? 'Make' : 'Makes'}.
							</p>
						{/if}
					</div>
				</div>
			{:else if !isResolving}
				<p class="choices-applied">The festivity has wound down.</p>
			{/if}
		</div>

	</ResolvingCard>
{/if}
