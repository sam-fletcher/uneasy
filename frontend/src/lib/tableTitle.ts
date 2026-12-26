// tableTitle.ts — a table's one title, in one place.
//
// The redesign gives every table a single title, shown in the table page's
// title bar and, in the same words, on the profile page's row for it:
//
//   Lobby · Prologue · Round 2 · Row 6 · Seek Answers · Row 6 · Scene · Shake-Up · Esteem · Game Over
//
// It names the middle level of detail. The phase alone is too coarse to earn the
// space, and the finer step belongs to the play area (DECISIONS, Screen anatomy),
// so the title names the row and its step (the plan's name while a plan is being
// played), the Prologue's round while its choosing is open (and its ranking steps
// after), the Shake-Up's category. Both surfaces call tableTitle, so they cannot
// disagree.
//
// Pure: no Svelte, no fetches. The input is shaped like the fields `Game` and
// `MyTable` already carry, so either passes straight in. `Game` has no field for
// three of them: `title_step` (which step of the row the table is on), `plan_type`
// and `outer_plan_type`. The server decides all three once
// (handler/table_title.go). The table page reads them off the row state, as
// `title_step`, `title_plan_type` and `title_outer_plan_type`; the profile list
// gets them as `MyTable.title_step`, `plan_type` and `outer_plan_type`. There is
// no client-side pick to keep in step with them.

import type { GamePhase, PlanType, PrologueRankingStep, TitleStep } from '#lib/api/index.js';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';

/** Everything a title is built from. Field names match `Game` and `MyTable`. */
export interface TableTitleInput {
	phase: GamePhase;
	/** The Main Event row (1–13); 0 before the first. */
	current_row: number;
	/** Which step of the row the table is on: `rowState.title_step` on the table page,
	 *  `title_step` from the profile list. "" or absent when the server has not said,
	 *  and the title is then the bare row. Main Event only. */
	title_step?: TitleStep | '';
	/** The plan the title names: `rowState.title_plan_type` on the table page, `plan_type`
	 *  from the profile list. Read only when the step is `plan`. */
	plan_type: PlanType | null;
	/** The plan that one is resolving inside, if any: `title_outer_plan_type` /
	 *  `outer_plan_type`. The title then names both, this one first. */
	outer_plan_type?: PlanType | null;
	/** The open Prologue round while the choosing is under way: `prologue_round_state.round` on
	 *  the table page, `prologue_round` from the profile list. Absent (or 0) when it is not known
	 *  yet, and the title then falls back to the stage's own name. Prologue choosing only. */
	prologue_round?: number;
	prologue_ranking_step: PrologueRankingStep | null;
	shake_up_category: string | null;
}

const SEPARATOR = ' · ';

const TRACK_NAME: Record<string, string> = {
	power: 'Power',
	knowledge: 'Knowledge',
	esteem: 'Esteem',
};

const capitalise = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** A name the client has no words of its own for, made a title: every word takes a capital. */
const titleWords = (s: string): string => s.split('_').map(capitalise).join(' ');
const trackName = (track: string): string => TRACK_NAME[track] ?? capitalise(track);

/** The Prologue step's own words. null is the first stage, where the players claim tiles in
 *  three rounds: the title names the open round ("Round 2"). Only when the round is not known
 *  (not sent yet, or 0) does it fall back to the stage's name, "Asset Creation". After round 3 the
 *  title is "Closing": the last claim ranks everyone by points, so no stage sits between them. */
function prologueStepName(step: PrologueRankingStep | null, round: number | undefined): string {
	if (step == null) return round && round > 0 ? `Round ${round}` : 'Asset Creation';
	if (step === 'closing') return 'Closing';
	return titleWords(String(step));
}

/** The words for each step of a row but a plan, whose name is the words. A finished row
 *  with nothing left to do has none: the title is the bare row. */
const ROW_STEP_NAME: Record<Exclude<TitleStep, 'plan'>, string> = {
	war: 'Ongoing War',
	arrival: 'Late Arrival',
	scene: 'Scene',
	prepare: 'Prepare',
	main_character: 'Main Character',
	ending_vote: 'Ending Vote',
	row_over: '',
};

/** Short names for a plan resolving inside another, where both must fit one line
 *  (owner, 2026-12-25). Alone, each keeps its own name. */
const NESTED_NAME: Partial<Record<PlanType, string>> = {
	host_festivity: 'Festivity',
	propose_duel: 'Duel',
};

const planName = (plan: PlanType): string => PLAN_SHORT[plan] ?? plan;

/** What the title says after "Row 6", "" for nothing. */
function rowStepName(t: TableTitleInput): string {
	if (!t.title_step) return '';
	// A step this client has not heard of says nothing, rather than a wrong name.
	if (t.title_step !== 'plan') return ROW_STEP_NAME[t.title_step] ?? '';
	if (!t.plan_type) return '';
	if (!t.outer_plan_type) return planName(t.plan_type);
	return [t.outer_plan_type, t.plan_type].map((p) => NESTED_NAME[p] ?? planName(p)).join(SEPARATOR);
}

/**
 * The table's title.
 *
 * | State                                   | Title                     |
 * |-----------------------------------------|---------------------------|
 * | lobby                                   | Lobby                     |
 * | prologue, choosing, round 2             | Prologue · Round 2        |
 * | prologue, choosing, round unknown       | Prologue · Asset Creation |
 * | prologue, closing                       | Prologue · Closing        |
 * | Main Event, a cost of battle or spoils  | Row 6 · Ongoing War       |
 * | Main Event, inside a plan               | Row 6 · Seek Answers      |
 * | Main Event, a duel at a festivity       | Row 6 · Festivity · Duel  |
 * | Main Event, a delayed newcomer due      | Row 6 · Late Arrival      |
 * | Main Event, a scene (any kind)          | Row 6 · Scene             |
 * | Main Event, the step after the scene    | Row 6 · Prepare           |
 * | Main Event, a main character owed       | Row 6 · Main Character    |
 * | Main Event, ending vote                 | Row 7 · Ending Vote       |
 * | Main Event, nothing left to do on a row | Row 13                    |
 * | Shake-Up, a category                    | Shake-Up · Esteem         |
 * | Shake-Up, before the first              | Shake-Up                  |
 * | game over                               | Game Over                 |
 * | Main Event before row 1                 | Main Event (unreachable)  |
 * | a retired or unknown phase              | its name, plainly         |
 *
 * Every word of a title takes a capital (owner, 2026-12-25).
 *
 * In the Main Event the title names the step of the row, never something smaller
 * happening inside it; a whole plan resolving inside another names both (owner,
 * 2026-12-25; docs/decisions/screen-anatomy/the-title-names-the-rows-step.md). The
 * other phases' wording was ruled on 2026-11-27 and 2026-11-28 ("Screens outside a
 * plan", the Prologue's first step renamed 2026-12-07), and its round naming on
 * 2026-12-09. The fallbacks ("Main Event", "Shake-Up" with no category, an unknown
 * phase) were not ruled.
 */
export function tableTitle(t: TableTitleInput): string {
	switch (t.phase) {
		case 'lobby':
			return 'Lobby';
		case 'prologue':
			return ['Prologue', prologueStepName(t.prologue_ranking_step, t.prologue_round)].join(SEPARATOR);
		case 'main_event': {
			// Unreachable too: advanceToMainEvent sets current_row to 1 before it
			// flips the phase. Here for a test seed that skips that.
			if (t.current_row < 1) return 'Main Event';
			return [`Row ${t.current_row}`, rowStepName(t)].filter(Boolean).join(SEPARATOR);
		}
		case 'shake_up':
			return t.shake_up_category ? ['Shake-Up', trackName(t.shake_up_category)].join(SEPARATOR) : 'Shake-Up';
		case 'ended':
			return 'Game Over';
	}
	// A phase this client has not heard of: say it plainly rather than nothing.
	return titleWords(String(t.phase));
}
