// warText.ts
// The words the war band and the war's panel say, as pure functions so the
// wording is tested rather than inferred from markup.
//
// A war is named for the two ends of it: "otto’s war on Wren" (the declarer
// and the first player they named, plus "and others" when there were more).
// Each side is called after its leader in the same way, so a choice reads
// "Join otto" and not "Join Side 1".

import type { Plan, Player, WarStateResponse } from '#lib/api/index.js';
import type { BattleSubmission } from '#lib/components/plans/war/BattleCostForm.svelte';
import { parseMakeWarData } from '#lib/plans/resolutionData/make_war.js';
import { playerName } from '#lib/components/plans/shared.js';
import { playerSlot } from '#lib/slotText.js';

export interface WarLeaders {
	/** Side 1: whoever declared the war. */
	declarer: string;
	/** Side 2: the first player the declarer named, or null if the plan doesn't say. */
	enemy: string | null;
	/** True when the declarer named more than one enemy. */
	andOthers: boolean;
}

export function warLeaders(plan: Plan, players: Player[]): WarLeaders {
	const enemies = parseMakeWarData(plan).enemy_player_ids ?? [];
	return {
		declarer: playerName(players, plan.preparer_id),
		enemy: enemies.length > 0 ? playerName(players, enemies[0]) : null,
		andOthers: enemies.length > 1,
	};
}

/** Who a war is named for, as ids, so a panel can draw each name with <PlayerName>
 *  (`war/WarNameText.svelte`). `warName` is the same words as one plain string. */
export function warParties(plan: Plan): { declarerID: number; enemyID: number | null; andOthers: boolean } {
	const enemies = parseMakeWarData(plan).enemy_player_ids ?? [];
	return { declarerID: plan.preparer_id, enemyID: enemies[0] ?? null, andOthers: enemies.length > 1 };
}

/** "otto’s war on Wren", or "otto’s war on Wren and others". Plain text: for what can't
 *  hold a component. Markup says it with `war/WarNameText.svelte`, so the names take colour. */
export function warName(plan: Plan, players: Player[]): string {
	const l = warLeaders(plan, players);
	if (l.enemy == null) return `${l.declarer}’s war`;
	return `${l.declarer}’s war on ${l.enemy}${l.andOthers ? ' and others' : ''}`;
}

/** The leader of a side: side 1 is the declarer, side 2 the first enemy named. */
export function sideLeader(side: 1 | 2, leaders: WarLeaders): string {
	return side === 1 ? leaders.declarer : (leaders.enemy ?? 'the enemy');
}

/** The same leader as a slot (`{p12}`), for wording a panel draws with <SlotText> so the name
 *  takes its player's colour. A side with no named enemy reads "the enemy", which is no slot. */
export function sideLeaderSlot(side: 1 | 2, plan: Plan): string {
	const parties = warParties(plan);
	const id = side === 1 ? parties.declarerID : parties.enemyID;
	return id == null ? 'the enemy' : playerSlot(id);
}

/** Where the war stands, in one or two words, for the band. */
export function warStatusWord(plan: Plan): 'planned' | 'under way' {
	return plan.status === 'pending' ? 'planned' : 'under way';
}

/**
 * The lede under the sheet's title: when the war starts or started, and what
 * being in it costs. The cost recurs every row, so each lede restates it.
 */
export function warLede(plan: Plan, war: WarStateResponse | null): string {
	const rule = 'everyone in it pays the cost of battle each time the record advances';
	if (plan.status === 'pending') {
		const row = plan.row_number != null ? ` for row ${plan.row_number}` : '';
		return `Planned${row}. Once it begins, ${rule}.`;
	}
	// The war begins on its plan's row. The war record's own start is the row it
	// was declared on, which is earlier by the length of the delay.
	const began = plan.row_number ?? war?.started_at_row ?? null;
	const since = began != null ? ` since row ${began}` : '';
	return `Under way${since}. ${rule[0].toUpperCase()}${rule.slice(1)}.`;
}

/** "Wren", "Wren and Mira", "Wren, Mira and Ash". */
export function nameList(names: string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The opponents a joiner on `side` pays against: every opposing participant who
 * hasn't surrendered. The same rule the server applies
 * (handler/plan_make_war_join.go), so the price shown is the price charged.
 */
export function joinOpponents(war: WarStateResponse, side: 1 | 2): number[] {
	return war.participants.filter((p) => p.surrendered_at_row == null && p.side !== side).map((p) => p.player_id);
}

/**
 * The line under the faint Join chips, when a war under way can't be joined right
 * now: the row it can be, and what joining then costs. A war is joined only in the
 * cost of battle at the start of a row (owner ruling, 2026-11-30: DECISIONS "Screen
 * anatomy", Out-of-turn actions; RULINGS, Make War). `next_join_row` comes from the
 * server, the same row its refusal names.
 */
export function joinClosedLine(war: WarStateResponse, waitsOnSpoils = false): string {
	// Spoils in any war hold every payment, a join's too, and are said first, as the server refuses
	// them first (RULINGS, Make War).
	if (waitsOnSpoils && war.next_join_row != null && war.next_join_row <= war.current_row) {
		return (
			'You can join once the spoils of war are taken, while the cost of battle is still being paid. ' +
			'Joining then is that row’s cost: one payment against each opponent.'
		);
	}
	// With two wars on a row, each is joined only in its own turn to pay (RULINGS, Make War, owner
	// 2027-01-01). The server refuses the same way (handler/plan_make_war_join.go).
	if (war.waits_on_older_war && war.next_join_row != null && war.next_join_row <= war.current_row) {
		return (
			'You can join once the older war is settled for this row. ' +
			'Joining then is that row’s cost: one payment against each opponent.'
		);
	}
	if (war.next_join_row != null && war.next_join_row <= war.current_row) {
		// Its cost is being paid this row, but something comes first (a roll or a vote):
		// the same step, shut for the moment.
		return (
			'You can join once what comes first this row is settled, while the cost of battle is still being paid. ' +
			'Joining then is that row’s cost: one payment against each opponent.'
		);
	}
	if (war.next_join_row == null) {
		return 'This war can’t be joined any more: the record has no later row for the cost of battle to fall on.';
	}
	return (
		`You can join at the start of row ${war.next_join_row}, when the cost of battle is next paid. ` +
		'Joining then is that row’s cost: one payment against each opponent.'
	);
}

export type JoinChoiceID = 'join1' | 'join2' | 'stay';

export interface JoinChoice {
	id: JoinChoiceID;
	/** The side joined, or null for staying out. */
	side: 1 | 2 | null;
	/** The chip: "Join otto". Slot text (lib/slotText.ts): draw it with <SlotText>. */
	label: string;
	/** The main button once this is picked: "Join otto’s side". Slot text. */
	button: string;
	/** What it costs, shown under the chips once this one is picked. Slot text. */
	cost: string;
}

/**
 * The three things a player outside the war can choose, with the cost of each.
 * `begun` is whether the delay vote has closed (the plan has a row). While the
 * vote is open a join is free and puts the joiner in the vote. After it, a join is
 * only possible in the cost of battle (`war.join_open`), and then it is that row's
 * cost, paid against each opponent as the joiner joins. Either way a participant
 * then pays the cost of battle each time the record advances, until the war ends.
 */
export function joinChoices(war: WarStateResponse, plan: Plan, begun: boolean): JoinChoice[] {
	const sides: (1 | 2)[] = [1, 2];
	const joins = sides.map<JoinChoice>((side) => {
		const leader = sideLeaderSlot(side, plan);
		const against = nameList(joinOpponents(war, side).map(playerSlot));
		const after = 'Then you pay the cost of battle each time the record advances, until the war ends.';
		let cost: string;
		if (!begun) {
			cost = `Joining is free while the war’s delay is still being voted, and you vote on it with the others. ${after}`;
		} else if (against === '') {
			cost = `Joining now is this row’s cost of battle, and no one is on the other side yet. ${after}`;
		} else {
			cost = `Joining now is this row’s cost of battle, paid against each opponent: now ${against}. ${after}`;
		}
		return {
			id: side === 1 ? 'join1' : 'join2',
			side,
			label: `Join ${leader}`,
			button: `Join ${leader}’s side`,
			cost,
		};
	});
	return [
		...joins,
		{
			id: 'stay',
			side: null,
			label: 'Stay out',
			button: 'Stay out',
			cost: 'Staying out tells the table you won’t join. You can still join later, while the war lasts.',
		},
	];
}

/**
 * Do a joiner's payments ask for the same thing twice: one note torn for two
 * opponents, or one asset leveraged for two? The server refuses them
 * (join-war is one transaction), so the button waits until each is its own.
 */
export function joinPaymentsClash(payments: (BattleSubmission | null)[]): boolean {
	const notes = new Set<number>();
	const leveraged = new Set<number>();
	for (const s of payments) {
		if (s?.kind !== 'battle') continue;
		if (s.choice === 'break_asset') {
			if (notes.has(s.marginalia_id)) return true;
			notes.add(s.marginalia_id);
		} else {
			for (const id of [s.asset_id_1, s.asset_id_2]) {
				if (leveraged.has(id)) return true;
				leveraged.add(id);
			}
		}
	}
	return false;
}

/** "Still to pay": one line per payer with every opponent they still owe, both in the order
 *  they pay ("The war's screens", owner, 2027-01-01). */
export function stillToPay(
	costs: WarStateResponse['outstanding_costs'],
): { payer_id: number; opponent_ids: number[] }[] {
	const owed = new Map<number, number[]>();
	for (const c of costs) owed.set(c.payer_id, [...(owed.get(c.payer_id) ?? []), c.opponent_id]);
	return [...owed].map(([payer_id, opponent_ids]) => ({ payer_id, opponent_ids }));
}

/** Whether the proposal on the table is the viewer's own with these words: the terms saved from
 *  the box that sent it are then spent, even if the answer never arrived (lib/savedText). */
export function draftIsOnTheTable(
	proposal: WarStateResponse['open_proposal'],
	viewerID: number | null,
	draft: string,
): boolean {
	return proposal != null && proposal.proposer_id === viewerID && proposal.terms === draft.trim();
}
