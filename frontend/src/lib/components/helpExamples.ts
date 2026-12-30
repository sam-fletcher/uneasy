// The made-up data Help feeds the app's own components.
//
// Help's examples are not drawings of the app, they are the app: the real
// DifficultyPiece, asset card and DieTile, handed numbers and names that belong to no
// table. So each fixture here has the shape its real caller passes (a complete Asset,
// a complete Player list, a DifficultyView as lib/plans/difficulty.ts builds one),
// and a field the component starts reading tomorrow is a type error here, not a blank.
//
// The made-up players are "You", "Alice" and "Bob", in seats 1 to 3, so they take the
// colours the real players in those seats take (playerColor reads the seat). Never a
// real or seeded player's name: Help is read by people at tables whose names it
// can't know.

import type { Asset, Marginalium, Player } from '#lib/api/index.js';
import { viewAtStop, type DifficultyView } from '#lib/plans/difficulty.js';
import { playerColor } from '#lib/players/playerColor.js';

function player(id: number, name: string): Player {
	return {
		id,
		game_id: 0,
		account_id: 0,
		display_name: name,
		joined_at: '',
		is_facilitator: false,
		token_color: null,
		seat_order: id,
	};
}

export const YOU = player(1, 'You');
export const ALICE = player(2, 'Alice');
export const BOB = player(3, 'Bob');
export const EXAMPLE_PLAYERS: Player[] = [YOU, ALICE, BOB];

// ── Rankings: the difficulty piece ─────────────────────────────────────────

/** You hold rank 2 in Knowledge and attempt a Knowledge plan: the difficulty is the rank, counted
 *  from the easy end, so 2. Knowledge, not Power: difficulty equals your own rank for most plans
 *  in that category (Seek Answers and Chronicle Histories both start from it), where only one
 *  Power plan does. Rank 2 and not 3, because at 3 attempting and defending both
 *  give 3 and the example would hide that they count from opposite ends. Nothing moves
 *  it off the rank's stop, so there is no bracket. Built with viewAtStop, the function the plans
 *  themselves use, so the difficulty is the real computation and not a number typed beside it. */
export const EXAMPLE_DIFFICULTY: DifficultyView = viewAtStop({
	playerID: YOU.id,
	category: 'knowledge',
	rank: 2,
	from: 'easy',
});

// ── Assets: one shut card ──────────────────────────────────────────────────

function note(id: number, position: number, text: string): Marginalium {
	return {
		id,
		asset_id: 1,
		position,
		text,
		is_torn: false,
		torn_at: null,
		torn_by_id: null,
		title: null,
	};
}

/** Your main character: a peer, leveraged, holding three secrets, of which you know one
 *  (so one eye and one crossed eye of two), with three marginalia. */
export const EXAMPLE_ASSET: Asset = {
	id: 1,
	game_id: 0,
	owner_id: YOU.id,
	creator_id: YOU.id,
	asset_type: 'peer',
	name: 'Lady Mirabel',
	is_main_character: true,
	is_leveraged: true,
	is_destroyed: false,
	created_at: '',
	destroyed_at: null,
	linked_card_suit: null,
	linked_card_value: null,
	marginalia: [note(1, 0, 'Silver-tongued'), note(2, 1, 'Second heir'), note(3, 2, 'Old war wound')],
	secret_count: 3,
};
/** How many of the asset's secrets you can read; the rest show as hidden from you. */
export const EXAMPLE_ASSET_KNOWN_SECRETS = 1;
export const EXAMPLE_ASSET_COLOR = playerColor(YOU);

// ── Dice: a finished roll ──────────────────────────────────────────────────

export interface ExampleDie {
	face: number;
	owner: Player;
	/** Struck by an opposing die with the same face. */
	cancelled: boolean;
	/** Why it counts or doesn't: the tile's accessible name, as DiceRollPanel words it. */
	label: string;
}

/** A roll against difficulty 3. You rolled two dice and Alice aided with one; Bob
 *  interfered with two. Only an actor's die is ever cancelled (the cancelling die is left
 *  intact), so Bob's 4 strikes your 4 and Bob's 5 matches nothing and stays plain.
 *  The surviving faces are 1 and 6: two distinct faces, one short of 3, a Mar. */
export const EXAMPLE_FOR: ExampleDie[] = [
	{ face: 4, owner: YOU, cancelled: true, label: 'Your die (base or banked die), cancelled by interference' },
	{ face: 1, owner: YOU, cancelled: false, label: 'Your die (base or banked die)' },
	{ face: 6, owner: ALICE, cancelled: false, label: "Alice's die (base or banked die)" },
];
export const EXAMPLE_AGAINST: ExampleDie[] = [
	{ face: 4, owner: BOB, cancelled: false, label: "Bob's die, interfering" },
	{ face: 5, owner: BOB, cancelled: false, label: "Bob's die, interfering" },
];
export const EXAMPLE_ROLL = { outcome: 'Mar', distinct: 2, difficulty: 3 } as const;
