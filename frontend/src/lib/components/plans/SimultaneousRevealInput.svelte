<!-- SimultaneousRevealInput.svelte
  Shared widget for simultaneous die-face reveals (liaise delay, make war delay,
  liaise's parting). Each participant picks a face; nothing is shown until every
  expected participant has submitted, at which point all faces are revealed.

  A face is a numbered tile, never pips (owner, 2026-12-05: pips belong only to the
  dice icon). Revealing NO die is not a face: where it is allowed (the parting) it is
  a separate "Part ways" chip under the dice, and goes to the server as 0.
-->
<script lang="ts">
	import './planPanel.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { submitReveal, type Player, type SimultaneousReveal } from '#lib/api/index.js';
	import { loadReveal } from './revealLoad';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { useLandRead } from '#lib/sync/handOffContext.js';
	import { REVEAL_EVENTS, TABLE_RESYNCED } from '#lib/sync/ws.js';
	import { retryOnce } from '#lib/sync/retryOnce.js';
	import { afterFailedMove, waitAWhile } from '#lib/plans/stepError.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';
	import { useUnansweredMove } from '#lib/plans/unansweredMove.svelte.js';
	import Chip from '#lib/components/shared/Chip.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import RevealedFaces from './RevealedFaces.svelte';

	interface Participant {
		/** The seat: the id a reveal entry is keyed by. */
		player_id: number;
		/** Whose name the seat shows. The preparer's seat shows whoever fills it, which
		 *  is a Make Demands winner when a demand has handed the seat over. */
		name_id: number;
	}

	interface Props {
		/** The plan's reveal id. Null once the plan has finished and cleared it: a
		 *  pick still in flight then has nothing left to refresh (see revealLoad.ts). */
		revealID: number | null;
		currentPlayerID: number;
		/** The roster, so a name in the reveal is drawn by <PlayerName>. */
		players: Player[];
		participants: Participant[];
		/** Offer "Part ways" beside the dice: revealing no die. It goes to the server as 0 (the
		 *  wire value for "no die"), and the parting's server side reads any 0 as no follow-up. */
		allowPartWays?: boolean;
		/** Inclusive upper bound on the face value. Default: 6. */
		maxFace?: number;
		/** Label shown above the picker. */
		prompt?: string;
		/** Entry ids this viewer submits for, when that isn't just their own id: a
		 *  Make Demands perform_steps winner fills the preparer's liaison seat (and
		 *  both seats, if they are also the partner). The server routes a submission
		 *  to the first of these still open; the picker stays live until none is. */
		actingAs?: number[];
		/** How a face is sent, for a reveal with its own route (the parting). `seat` is said by a viewer
		 *  who holds more than one. Left out, the face goes to the shared delay-vote route. */
		send?: (face: number, seat?: number) => Promise<unknown>;
		/** Inside a watcher's copy (round 16): `currentPlayerID` is the first waiting player, whose own
		 *  empty ballot is drawn grey, and these are the seats the real VIEWER fills. Once every one of
		 *  them is in, the viewer's own locked ballot is told beside the copy (OwnSettled), from the
		 *  viewer's own reveal payload: the server returns a caller's own face before the reveal and
		 *  nobody else's, and the copy never draws a face from the player it is drawn as. */
		viewerSeats?: number[];
		/** The reveal as already loaded, for a render test: the widget loads its own after it mounts,
		 *  which a server render never reaches. The app never passes it. */
		initial?: SimultaneousReveal | null;
	}

	let {
		revealID,
		currentPlayerID,
		players,
		participants,
		allowPartWays = false,
		maxFace = 6,
		prompt = 'Pick a face',
		actingAs,
		send,
		viewerSeats,
		initial = null,
	}: Props = $props();

	/** The entry a viewer who fills `seats` has submitted: once EVERY seat is in, the first of them; else null.
	 *  Whose entry counts is the caller's to say: the screen's own player for a live ballot, the real viewer's
	 *  seats (`viewerSeats`) for the locked ballot told beside a copy. */
	function submittedEntry(r: SimultaneousReveal | null, seats: number[]) {
		if (!r) return null;
		const done = new Set(r.entries.filter((e) => e.revealed_at != null).map((e) => e.player_id));
		return seats.every((seat) => done.has(seat))
			? (r.entries.find((e) => seats.includes(e.player_id) && e.revealed_at != null) ?? null)
			: null;
	}

	let reveal = $state<SimultaneousReveal | null>(untrack(() => initial));
	// A live ballot seeds the highlight from the viewer's own submitted face (the server returns a caller's
	// own face before the reveal). A COPY (`viewerSeats` given) never does: it is another player's empty
	// ballot, and a face on that player's entry must not become a pick on it.
	let picked = $state<number | null>(
		untrack(() =>
			viewerSeats === undefined ? (submittedEntry(initial, actingAs ?? [currentPlayerID])?.face ?? null) : null,
		),
	);
	let busy = $state(false);
	// Two lifetimes: what a failed read says goes when a read succeeds; what a failed submit says stays
	// until the player acts again, or one of their seats' faces is seen to be in (`line`, below).
	let loadError = $state('');

	/** The wire value for "revealed no die". */
	const PART_WAYS = 0;
	const faces = $derived(Array.from({ length: maxFace }, (_, i) => i + 1));

	// Submission status uses revealed_at, not face: faces stay hidden until the
	// whole reveal completes, but revealed_at is set the moment a player submits.
	const mySeats = $derived(actingAs ?? [currentPlayerID]);
	const submittedIDs = $derived(
		new Set(reveal?.entries.filter((e) => e.revealed_at != null).map((e) => e.player_id) ?? []),
	);
	// The viewer is "done" once every seat they act for is in.
	const mySubmission = $derived(submittedEntry(reveal, mySeats));
	// No reveal yet (the first read is out, or has failed): the form is drawn locked. A revealID that is
	// null never gets one (lib/components/plans/revealLoad.ts), so the form stays locked for good.
	const unread = $derived(reveal == null);
	// The viewer's own ballot, for a copy: the faces of the viewer's seats, once they are all in. Only
	// ever the caller's own entries carry a face before the reveal (the server masks the rest).
	const viewerFaces = $derived.by(() => {
		if (!viewerSeats || viewerSeats.length === 0 || !reveal) return null;
		if (!viewerSeats.every((seat) => submittedIDs.has(seat))) return null;
		return viewerSeats
			.map((seat) => reveal!.entries.find((e) => e.player_id === seat)?.face)
			.filter((f): f is number => f != null);
	});
	const waitingOn = $derived(participants.filter((p) => !submittedIDs.has(p.player_id)));
	// How many of the viewer's seats are in. It moves when a face of theirs lands, and only then.
	const mySeatsIn = $derived(mySeats.filter((seat) => submittedIDs.has(seat)).length);
	// Neither the key nor the line holds a face: one seat's is never shown to another.
	const line = new StepLine(() => `${revealID}:${mySeats.join()}:${mySeatsIn}`);
	const unanswered = useUnansweredMove(() => mySeatsIn);
	// The seats the server has taken a face for, which the page's own read may not show yet.
	const taken: number[] = [];

	const landRead = useLandRead();

	/** Reads the reveal, and resolves once it is on the page. A delay vote found closed is a step the row
	 *  state is about to take away (the plan has its row, the turn passes on), so the faces turned up wait
	 *  for it with everything else of the hand-off (lib/sync/handOff.ts, `endsVote`): the vote stays as it was. */
	async function read() {
		try {
			const loaded = await loadReveal(revealID);
			if (loaded == null) return;
			await new Promise<void>((landed) =>
				landRead({
					endsVote: loaded.is_complete && loaded.plan_id != null ? loaded.plan_id : undefined,
					apply: () => {
						reveal = loaded;
						// Restore the local highlight after a reload: the server returns the
						// viewer's own face even before completion, so re-seed `picked` from it. A pick
						// made while a lost answer's face was still on its way is not what is in.
						const mine = loaded.entries.filter((e) => mySeats.includes(e.player_id));
						const stands = picked != null && mine.some((e) => e.face === picked);
						if (viewerSeats === undefined && !stands && mySubmission?.face != null) {
							picked = mySubmission.face;
						}
						landed();
					},
				}),
			);
			loadError = '';
			retry.succeeded();
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Failed to load reveal';
			retry.failed();
		}
	}
	// A failed read is asked again once, a moment later (lib/sync/retryOnce); every outside reason to read (an
	// event, a resync, the player's own submit) makes that budget whole again.
	const retry = retryOnce(() => void read(), 3000);
	onDestroy(() => retry.destroy());
	function refresh() {
		retry.fresh();
		return read();
	}

	async function submit() {
		if (picked == null || busy || revealID == null || unread) return;
		busy = true;
		line.text = '';
		const face = picked;
		// A player holding both seats says which one the face is for (handler/move_step.go). The same face again
		// with no answer goes to the seat it first named, even once the page shows that seat in: with two faces
		// out, it can't tell which landed, so the pick stays and may be tapped.
		const open = mySeats.find((s) => !submittedIDs.has(s) && !taken.includes(s)) ?? mySeats[0];
		const seat = unanswered.sent(
			mySeatsIn,
			face,
			() => {
				if (mySubmission == null && picked === face) picked = null;
			},
			{ step: open, compared: true },
		);
		try {
			await (send ? send(face, mySeats.length > 1 ? seat : undefined) : submitReveal(revealID, face));
			unanswered.answered();
			taken.push(seat);
			// Until the reveal is on the page (it may wait for the row state), the pick stays as it was, under
			// the busy button.
			await refresh();
			// A viewer holding several seats still has another face to give: start
			// the next pick clean rather than carrying the last one over. One who is done keeps theirs
			// lit under "Submitted" (the refresh restores it from the server's answer, as on a reload).
			if (mySubmission == null) picked = null;
		} catch (e) {
			line.text = e instanceof Error ? e.message : 'Failed to submit';
			unanswered.failed(e);
			// A face that landed is on the reveal's own read, which the table's load doesn't wait for.
			await afterFailedMove(e, () => {});
			await waitAWhile(refresh());
		} finally {
			busy = false;
		}
	}

	/** Whether a panel above leaves its own read's line `words` unsaid: a line here is saying them, or a face is
	 *  out and its answer will say what is wrong. One lost connection, one line. */
	export function speaksFor(words: string): boolean {
		return busy || words === line.text || words === loadError;
	}

	function onRevealEvent(e: Event) {
		const detail = (e as CustomEvent<{ reveal_id: number }>).detail;
		if (detail.reveal_id === revealID) void refresh(); // catches its own errors
	}

	useWindowEvents(REVEAL_EVENTS, onRevealEvent);
	// The page's resync too: a face handed in while the socket was away was never broadcast to this phone.
	useWindowEvents([TABLE_RESYNCED], () => void refresh());
	onMount(refresh);
</script>

<div class="choices-section">
	{#if reveal?.is_complete}
		<p class="choices-header">The reveal</p>
		<RevealedFaces {players} {participants} entries={reveal.entries} />
		<!-- A parting where either player parted ways has no delay to tell: its result_delay is 0, which
		     would read as "no rows", not as "no next meeting". -->
		{#if reveal.result_delay != null && !reveal.entries.some((e) => e.face === PART_WAYS)}
			<p class="choices-note">Result delay: <strong>{reveal.result_delay}</strong></p>
		{/if}
	{:else}
		<!-- Drawn at once, and locked while the first read is out (`unread`): the same elements the open vote
		     unlocks in place when the read answers, so nothing above or beside them moves. Nothing here claims
		     what the read has not yet said: no count, no ballot, no "Submitted". -->
		{const submitted = $derived(mySubmission != null)}
		<p class="picker-label">{prompt}</p>
		<!-- After submitting, the picker stays visible with the chosen face
		     highlighted but locked: the faces are disabled and Submit flips to a
		     non-interactive "Submitted" state. The faces carry no player's colour: they are
		     choices, not anyone's die yet. -->
		<div class="chip-row face-row">
			{#each faces as face (face)}
				<Chip
					class="face-chip"
					selected={picked === face}
					aria-label="Pick {face}"
					disabled={unread || submitted || busy}
					onclick={() => (picked = face)}
				>
					{face}
				</Chip>
			{/each}
		</div>
		{#if allowPartWays}
			<div class="chip-row face-row">
				<Chip
					selected={picked === PART_WAYS}
					disabled={unread || submitted || busy}
					onclick={() => (picked = PART_WAYS)}
				>
					Part ways
				</Chip>
			</div>
		{/if}
		<div class="submit-row">
			{#if submitted}
				<!-- Greyed out like any button that can't be pressed, with the tick that says it is in. -->
				<button class="action-btn submitted" disabled aria-disabled="true">
					<ToneMark tone="success" /> Submitted
				</button>
			{:else}
				<button class="action-btn primary" onclick={submit} disabled={unread || busy || picked == null}>
					{busy ? '…' : 'Submit'}
				</button>
			{/if}
		</div>
		<!-- Who is still owed is the step heading's who-line, which names at most two players (one, when you are one of them), so
		     the progress stays here as a count; the last face in says what happens next. Nothing of it before the read. -->
		{#if reveal}
			{#if waitingOn.length === 0}
				{#if submitted}<p class="choices-note">All submissions in — revealing…</p>{/if}
			{:else if waitingOn.length < participants.length}
				<p class="choices-note">{participants.length - waitingOn.length} of {participants.length} submitted.</p>
			{/if}
		{/if}
		<!-- The viewer's own locked ballot, settled, beside the copy (round 16: where everyone fills in the same
		     ballot, a finished player's settled part is their own locked ballot). Not faded like the copy. -->
		{#if viewerFaces}
			<div data-watching="off" class="own-ballot" role="group" aria-label="Your locked ballot">
				<p class="picker-label">Your ballot</p>
				<div class="chip-row face-row">
					{#each faces as face (face)}
						<Chip class="face-chip" selected={viewerFaces.includes(face)} disabled aria-label="Your pick {face}">
							{face}
						</Chip>
					{/each}
				</div>
				{#if allowPartWays}
					<div class="chip-row face-row">
						<Chip selected={viewerFaces.includes(PART_WAYS)} disabled aria-label="Your pick: part ways">Part ways</Chip>
					</div>
				{/if}
			</div>
		{/if}
	{/if}

	<!-- A failed submit reads the reveal again, and with no connection both say the same: the submit's line is
	     the one drawn. While a submit is out the read's line waits, since its answer will say what is wrong. -->
	{#if loadError && !busy && loadError !== line.text}<ErrorText message={loadError} />{/if}
	{#if line.text}<ErrorText message={line.text} />{/if}
</div>

<style>
	.face-row {
		justify-content: center;
	}
	.own-ballot {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.submit-row {
		display: flex;
		justify-content: center;
	}
	/* A face is a chip in the SHAPE of a die tile (DieTile's piece corner, a --size-tap square, the
	   numeral at body size and weight 600), not a DieTile inside a chip: a tile inside a chip is
	   wider than the tile, and six no longer fit one row at 375px. The chip recipe still carries
	   the state (gold when chosen, faint when locked). Locked faces: the chosen one keeps its
	   gold border (the chip recipe's chosen-and-locked look); the rest are hairlines. */
	.face-row :global(.chip.face-chip) {
		width: var(--size-tap);
		padding: 0;
		border-radius: var(--radius-piece);
		font-weight: 600;
	}
	.face-row :global(.chip:disabled) {
		cursor: default;
	}
</style>
