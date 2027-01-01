// Make War's open steps are named by the row state, not by a plan label (waitingOn.ts: the
// delay vote is `await_delay_reveal`, the start of each row `await_battle_cost`), so the words
// live here. The last two head a viewer's own optional move below a watcher's copy
// (MakeWarPanel), which is no step the game waits on and so takes no step's name.

/** The delay vote: both Make War and Clandestinely Liaise reveal this way, so one phrase does. */
export const DELAY_REVEAL_LABEL = 'the delay reveal';
/** What the vote itself asks, for both plans (owner, 2027-01-01: plain words, no talk of die faces). */
export const DELAY_VOTE_PROMPT = 'Vote on how many rows the plan should be delayed before resolving.';
/** The start of a row on which a war is paid for. */
export const BATTLE_COST_LABEL = 'pay the cost of battle';
/** An outsider's way into a war, in the delay vote and in the cost of battle (owner, 2026-12-24):
 *  they aren't in the vote and owe no cost, and the copy above already wears that step's name. */
export const WAR_JOIN_LABEL = 'join a side';
/** The proposer's Withdraw, while their terms are open: they can't pay until the vote closes. */
export const PEACE_TERMS_LABEL = 'your peace terms';
