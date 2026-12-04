// Make War's open steps are named by the row state, not by a plan label (waitingOn.ts: the
// delay vote is `await_delay_reveal`, the start of each row `await_battle_cost`), so the words
// live here for the one other place that needs them: the heading over a viewer's own way into the
// war below a watcher's copy (MakeWarPanel). Joining is part of one of those two steps: free in
// the delay vote, and in the cost of battle it IS paying the cost (RULINGS, Make War; the join is
// accepted in exactly those two windows, handler/plan_make_war_join.go).

/** The delay vote: both Make War and Clandestinely Liaise reveal this way, so one phrase does. */
export const DELAY_REVEAL_LABEL = 'the delay reveal';
/** The start of a row on which a war is paid for. */
export const BATTLE_COST_LABEL = 'pay the cost of battle';

/** The step a war join belongs to, worded as the game would if it waited on the joiner: the delay
 *  vote until the war has a row, the cost of battle after. */
export const warJoinStepLabel = (begun: boolean): string => (begun ? BATTLE_COST_LABEL : DELAY_REVEAL_LABEL);
