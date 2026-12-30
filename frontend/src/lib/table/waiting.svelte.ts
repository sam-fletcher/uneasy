// waiting.svelte.ts — who the game is waiting on, on the table page: the one WaitingOnState each
// phase view writes, and what is read from it (the open step's heading, the chips' clocks, whether
// it is your move, the muted marks). Made during the page's set-up, since it registers effects in
// the page's lifetime.

import { untrack } from 'svelte';
import type { Game, Player, PlayerActivity } from '#lib/api/index.js';
import { createMuteMarks } from '#lib/notifications/muteMarks.js';
import { stepHeading } from './stepHeading.js';
import type { WaitingOnState } from './waitingOn.js';

export interface WaitingDeps {
	game: () => Game | null;
	players: () => Player[];
	viewerID: () => number | null;
	activity: () => PlayerActivity[];
	setActivity: (activity: PlayerActivity[]) => void;
}

/* eslint-disable svelte/prefer-svelte-reactivity -- each Set is replaced whole, never changed in place */
export function createWaiting(deps: WaitingDeps) {
	// Each phase view writes its WaitingOnState here; the page renders the
	// bar from this single source. Lobby has no phase-view component, so
	// its lobby state is computed below.
	let waitingOn = $state<WaitingOnState>({ waitees: [] });
	// The lobby's heading is "Gather the table" while a seat is empty and then
	// "Start the Prologue" (the owner's wording, Round 8). Only the facilitator can
	// start, so the second is theirs to do and everyone else's to watch.
	const lobbyWaitingOn = $derived.by<WaitingOnState>(() => {
		const game = deps.game();
		const players = deps.players();
		if (!game || game.phase !== 'lobby') return { waitees: [] };
		if (players.length < 2) {
			const need = 2 - players.length;
			return {
				waitees: [{ kind: 'label', text: `${need} more player${need === 1 ? '' : 's'}` }],
				stepLabel: 'gather the table',
			};
		}
		const facilitator = players.find((p) => p.is_facilitator);
		return {
			waitees: facilitator ? [{ kind: 'player', playerID: facilitator.id }] : [],
			stepLabel: 'start the Prologue',
		};
	});
	// The end waits on no one, so it has no who-line: the heading names what the
	// screen shows (`alone`, lib/table/stepHeading.ts).
	$effect(() => {
		const game = deps.game();
		if (game?.phase === 'lobby') waitingOn = lobbyWaitingOn;
		else if (game?.phase === 'ended') waitingOn = { waitees: [], stepLabel: 'final standings', alone: true };
	});

	// The open step's heading for the phases that don't draw it themselves.
	const heading = $derived(stepHeading(waitingOn, deps.viewerID(), deps.players()));

	// Every player the game is currently waiting on — drives the clock on the
	// player row's chips, and whether Play's badge is lit. Derived from
	// `waitingOn`, NOT blockingPlayerID: the latter is phase-specific and
	// single-player, while a row can be waiting on several people at once (see
	// waitingOn.ts / ResolvingWaitees). Sharing the bar's source is the point —
	// the clock and the open step's heading can never disagree.
	//   'everyone' marks everyone: going dark there would read as "not you".
	//   'label' waitees (e.g. "facilitator to start") name no player → mark none.
	const waitingPlayerIDs = $derived.by<Set<number>>(() => {
		const ws = waitingOn.waitees;
		if (ws.some((w) => w.kind === 'everyone')) return new Set(deps.players().map((p) => p.id));
		return new Set(ws.flatMap((w) => (w.kind === 'player' ? [w.playerID] : [])));
	});
	// Who the chips and Play's dot named as a roll's dice began to fall, kept until they land: the
	// list as it is now would tell the answer first (#lib/roll/rollSheet). null the rest of the time.
	let heldWaiting = $state.raw<Set<number> | null>(null);
	const shownWaiting = $derived(heldWaiting ?? waitingPlayerIDs);
	// Who has muted the table, or every table. It comes with a full load only, so a player who
	// stops being waited on has their mark dropped here (lib/notifications/muteMarks.ts).
	const muteMarks = createMuteMarks();
	$effect(() => {
		const ids = shownWaiting;
		untrack(() => deps.setActivity(muteMarks.waiting(ids, deps.activity())));
	});
	const mutedPlayerIDs = $derived(
		new Set(
			deps
				.activity()
				.filter((a) => a.reminder_muted)
				.map((a) => a.player_id),
		),
	);

	const yourMove = $derived.by(() => {
		const me = deps.viewerID();
		return me != null && (heldWaiting ?? waitingPlayerIDs).has(me);
	});

	return {
		get on() {
			return waitingOn;
		},
		set on(v) {
			waitingOn = v;
		},
		get heading() {
			return heading;
		},
		/** Who `on` names now. */
		get playerIDs() {
			return waitingPlayerIDs;
		},
		/** Who the chips and Play's dot name: held while a roll's dice fall. */
		get shown() {
			return shownWaiting;
		},
		get yourMove() {
			return yourMove;
		},
		get mutedPlayerIDs() {
			return mutedPlayerIDs;
		},
		muteMarks,
		/** Holds the chips and Play's badge as they are; the returned function lets them change. */
		holdClocks() {
			heldWaiting = untrack(() => waitingPlayerIDs);
			return () => {
				heldWaiting = null;
			};
		},
	};
}
