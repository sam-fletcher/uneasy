// rollLine.ts — a roll's line in the chat, the `roll.resolved` post, before and after the player has seen
// the dice (DECISIONS "The roll's sheet", "Who sees it, and when"; owner, 2026-12-27 and 2026-12-28).
// Until they have, the line says how many dice were thrown and against what, and not how they came out.
// It is for suspense, not secrecy: the post goes on carrying the result.
//
// Pure: no Svelte, no fetches. Whether this player has seen the roll is lib/rollsSeen's to say.

import type { ChatPost, Plan } from '#lib/api/index.js';
import { countWord } from '#lib/components/plans/duel/shared.js';

export interface RollLine {
	rollID: number;
	/** The words that keep the result back, in the body's own markup (#lib/logMarkup). Null for a line that
	 *  always says its result: a roll from before posts counted their dice, all marked seen when the sheet
	 *  shipped. */
	keptBack: string | null;
}

// What handler/system_posts.go `EmitRollResolved` writes after the roller's name.
const RESULT = / rolled \d+ vs difficulty \d+ → (?:Make|Mar)$/;

/** A press on the line's "See the dice": the roll's sheet, and not a tap on the line too, which would show
 *  its time. */
export function pressSeeTheDice(
	press: Pick<Event, 'stopPropagation'>,
	rollID: number,
	openRoll: ((rollID: number) => void) | undefined,
): void {
	press.stopPropagation();
	openRoll?.(rollID);
}

/**
 * The post as a roll's line, which has "See the dice" under it; null for any other post, and for the lines
 * that stay plain log lines: the roll that ends a duel, whose dice were seen in the bouts, and a roll with no
 * plan. A duel's plan that isn't loaded yet can't be told apart here: until the plans land, its line is a
 * roll's line too.
 */
export function rollLine(
	post: Pick<ChatPost, 'system_code' | 'system_data' | 'body' | 'plan_id'>,
	plans: readonly Pick<Plan, 'id' | 'plan_type'>[],
): RollLine | null {
	if (post.system_code !== 'roll.resolved' || post.plan_id == null) return null;
	const data = (post.system_data ?? {}) as Record<string, unknown>;
	const rollID = data.roll_id;
	if (typeof rollID !== 'number') return null;
	if (plans.some((p) => p.id === post.plan_id && p.plan_type === 'propose_duel')) return null;

	const dice = data.dice_for;
	const difficulty = data.effective_difficulty;
	const result = RESULT.exec(post.body);
	if (typeof dice !== 'number' || typeof difficulty !== 'number' || !result) return { rollID, keptBack: null };
	const who = post.body.slice(0, result.index);
	return {
		rollID,
		keptBack: `${who} rolled ${countWord(dice)} ${dice === 1 ? 'die' : 'dice'} against difficulty ${difficulty}.`,
	};
}
