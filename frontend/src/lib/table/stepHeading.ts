// stepHeading.ts
// The open step's heading: the ONE place the game says, in words, what it is
// asking of whom. Two lines (Round 6, "Inside a step" in the decisions):
//
//     Your move · also ◆ alice          the who-line, 14px
//     Aid or interfere                  the heading, the step alone, 18px
//
// The who-line says "Your move" (bright gold) when the viewer is among the people
// the game waits on, naming anyone else owed beside them; otherwise "Waiting on"
// (faint) and the players' names in their colours, at most two, then "and others".
// When the viewer is among them the also-line names one other player (MAX_NAMED_WITH_YOURS).
// The step label never has to finish a sentence: it is the step alone, capitalised.
//
// This replaces the page-level Waiting On bar. The facts come from the same
// derivation as before (lib/table/waitingOn.ts, which reads the server's
// acting_player_ids), so who the game waits on can't drift. The other places that
// show it do so through a mark, not words: the clock on a player's chip.
//
// Pure (no Svelte, no state) so the grammar is unit-tested on its own.

import type { Player } from '#lib/api/index.js';
import type { Waitee, WaitingOnState } from './waitingOn.js';

/** One name on the who-line: a player (drawn in their colour, with their shape) or
 *  plain words (a lobby's "1 more player to join", or "someone" for a player the
 *  roster can't find). */
export type WhoPart = { player: Player; demandedFrom?: DemandedFrom } | { text: string };

/** Whom a demand is from, as the who-line says it: "you" on the preparer's own screen (design
 *  principle 10: "you" is the reader), otherwise the preparer's own name. */
export type DemandedFrom = Player | 'you';

export interface StepHeading {
	/** The step alone, capitalised ("Aid or interfere"). Empty when the state has no
	 *  step to name; the who-line then stands as the heading. */
	label: string;
	/** The asset `label` ends with, drawn in italics like any asset's name (`<AssetName>`). */
	labelAsset?: string;
	/** The viewer is one of the people the game is waiting on. */
	yours: boolean;
	/** The viewer is acting under a Make Demands draw: the preparer it is demanded from, drawn as the
	 *  red "demanded from you / ravi" after "Your move". The server says who acts under a demand
	 *  (`RowState.demanded_player_ids`); this only carries it. */
	yoursDemandedFrom?: DemandedFrom;
	/** With any red "demanded from" words: the plan the demand is on and the Make Demands winner whose
	 *  demand it is, so the hand in front of the words can open its card ("About sol's demand"). */
	demand?: { planID: number; demander: Player };
	/** The viewer is not, and the game waits on a player: so what they see of the open
	 *  step is a copy of that player's screen, drawn faded (`data-watching`, app.css).
	 *  It is derived from the same waitees as `yours` and the who-line, so the grey and
	 *  the line can never disagree: the instant the viewer joins or leaves the waitees,
	 *  both flip together. A state with no player owed (the lobby's "1 more player to
	 *  join", the end's "Final standings") has no screen to copy. */
	watching: boolean;
	/** Whose screen the copy is: the FIRST player the game waits on, in the server's
	 *  `acting_player_ids` order (the who-line's first name). Set exactly when `watching`
	 *  is, so a viewer's copy and its grey flip together; when that player finishes the
	 *  next one is first and the copy becomes theirs, with no mark and no reload. Null
	 *  for a waitee (their own live screen) and for a state with no player owed. A turn scene in
	 *  play ignores it: its copy is always the focus player's screen (decisions: "Who the scene
	 *  waits on"). */
	copyOf: number | null;
	/** Who else is owed, for the who-line: every player but the viewer, at most
	 *  `MAX_NAMED` of them (`MAX_NAMED_WITH_YOURS` when the line says "Your move"),
	 *  then any free-text waitee. */
	who: WhoPart[];
	/** More players are owed than are named ("and others"). */
	more: boolean;
	/** The state waits on no one and names its step anyway (the end's "Final
	 *  standings"): the heading stands alone, with no who-line above it. */
	alone?: boolean;
	/** The heading of a viewer's own optional move, drawn below a copy: the who-line reads "While you
	 *  wait" (bright gold, the who-line's own style) in place of "Your move" / "Waiting on", and the
	 *  label is the move's own: its step heading as it would read if the game waited on the viewer, or,
	 *  for a war's join and Withdraw, which are no step of their own, a name for the move. Owner
	 *  rulings, 2026-12-03 and, for "Join a side", 2026-12-24 (decisions: "Several players acting",
	 *  "The optional move's heading"). */
	whileYouWait?: boolean;
	/** The scene ending's own line above the step, and whose it is. The line speaks to the reader
	 *  (decisions: "Several players acting"): 'you' is the scene's owner on their own screen
	 *  ("When you're satisfied", bright gold); on a watcher's copy it names the owner ("When alice is
	 *  satisfied"), 'someone' when the roster can't find them. */
	whenSatisfied?: 'you' | 'someone' | Player;
}

/** The heading over a viewer's own optional move below a watcher's copy: "While you wait", then the
 *  move's own label at full heading size (`whileYouWait` says which words: "the festivity", "join a
 *  side"). */
export function whileYouWaitHeading(label: string): StepHeading {
	return {
		label: capitalise(label),
		yours: true,
		watching: false,
		copyOf: null,
		who: [],
		more: false,
		whileYouWait: true,
	};
}

/** The heading as one sentence, for a heading whose own content holds a button (the demand's hand): the
 *  words StepHeading.svelte draws, without the button or the decorative "·". Only the who-lines that can
 *  carry "demanded from" are worded here: "Your move" and "Waiting on". */
export function headingName(h: StepHeading): string {
	const from = (d: DemandedFrom | undefined) =>
		d == null ? '' : ` demanded from ${d === 'you' ? 'you' : d.display_name}`;
	const names = h.who.map((part, i) => {
		const word = 'player' in part ? part.player.display_name + from(part.demandedFrom) : part.text;
		if (i < h.who.length - 1) return word + (i + 2 === h.who.length && !h.more ? ' and' : ',');
		return word + (h.more ? ' and others' : '');
	});
	const who = h.yours
		? ['Your move' + from(h.yoursDemandedFrom), ...(names.length ? ['also', ...names] : [])]
		: ['Waiting on', ...names];
	return h.label ? `${who.join(' ')}. ${h.label}` : who.join(' ');
}

function demandedFromFor(id: number | undefined, viewerID: number | null, players: Player[]): DemandedFrom | null {
	if (id == null) return null;
	if (id === viewerID) return 'you';
	return players.find((x) => x.id === id) ?? null;
}

/** At most this many PLAYERS are named; the rest become "and others". */
export const MAX_NAMED = 2;
/** The cap when the line starts "Your move · also": one other name, then "and others".
 *  Two names with the "also" came to about 19 characters, and the line wrapped at 375px
 *  (Spectral 14px). One name fits any name to the 20-character cap. The owner's ruling,
 *  2026-12-11 ("Tighter names"). "Waiting on" keeps `MAX_NAMED`. */
export const MAX_NAMED_WITH_YOURS = 1;

export const capitalise = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The heading for the step the game is on, or null when it is waiting on no
 * one (a beat the server ends by itself) — a step with nothing asked of anyone
 * has no "current ask" to state. The one exception is a state that sets `alone`
 * (the end's "Final standings"): its heading stands alone, with no who-line.
 *
 * When the viewer is among the waitees the line is theirs ("Your move") and
 * names one other owed beside them ("· also alice", then "and others" if more
 * are owed): the heading must be
 * readable at a glance, and the colours tell a watcher whose pieces the step's
 * colours belong to.
 */
export function stepHeading(
	state: WaitingOnState,
	currentPlayerID: number | null,
	players: Player[],
): StepHeading | null {
	const waitees = state.waitees;
	if (waitees.length === 0) {
		// Nobody owed is usually a beat the server ends by itself, with nothing to
		// state (the Main Event produces it whenever its acting set is empty, with a
		// step label still set). Only a state that says so (`alone`: the end's "Final
		// standings") draws its heading with no who-line.
		return state.alone && state.stepLabel
			? {
					label: capitalise(state.stepLabel),
					yours: false,
					watching: false,
					copyOf: null,
					who: [],
					more: false,
					alone: true,
				}
			: null;
	}

	const everyone = waitees.some((w) => w.kind === 'everyone');
	const me = currentPlayerID != null && waitees.some((w) => w.kind === 'player' && w.playerID === currentPlayerID);
	const yours = everyone || me;

	// The other players owed: the viewer is never named on their own line.
	const owed: WhoPart[] = [];
	for (const w of waitees as Waitee[]) {
		if (w.kind !== 'player' || w.playerID === currentPlayerID) continue;
		const p = players.find((x) => x.id === w.playerID);
		const from = demandedFromFor(w.demandedFrom, currentPlayerID, players);
		owed.push(p ? { player: p, ...(from ? { demandedFrom: from } : {}) } : { text: 'someone' });
	}
	const cap = yours ? MAX_NAMED_WITH_YOURS : MAX_NAMED;
	const more = owed.length > cap;
	const who: WhoPart[] = owed.slice(0, cap);
	// A label waitee ("1 more player to join") is free text, not a player: it is
	// said as it is written and never counted toward the cap.
	for (const w of waitees) if (w.kind === 'label') who.push({ text: w.text });

	// Not the viewer's and nobody nameable: still say it is someone else's.
	if (!yours && who.length === 0) who.push({ text: 'others' });

	const label = capitalise(state.stepLabel ?? '');
	const watching = !yours && waitees.some((w) => w.kind === 'player');
	const first = waitees.find((w) => w.kind === 'player');
	const copyOf = watching && first?.kind === 'player' ? first.playerID : null;
	const mine = waitees.find((w) => w.kind === 'player' && w.playerID === currentPlayerID);
	const yoursDemandedFrom =
		mine?.kind === 'player' ? demandedFromFor(mine.demandedFrom, currentPlayerID, players) : null;
	const demander = state.demand ? players.find((x) => x.id === state.demand!.demanderID) : undefined;
	const anyDemanded = yoursDemandedFrom != null || who.some((w) => 'demandedFrom' in w && w.demandedFrom);
	return {
		label,
		...(state.stepAsset ? { labelAsset: state.stepAsset } : {}),
		yours,
		watching,
		copyOf,
		who,
		more,
		...(yoursDemandedFrom ? { yoursDemandedFrom } : {}),
		...(state.demand && demander && anyDemanded ? { demand: { planID: state.demand.planID, demander } } : {}),
	};
}
