// table.svelte.ts — what the Prologue shares across one table's page: the round, the live events and
// the board. The page makes one per table and gives it to the WebSocket handler (which feeds the round
// and the events), to PrologueView (which reads the round, subscribes, and publishes the board) and to
// the title bar (which reads the board for its Rankings sheet). See roundStore.svelte.ts and
// boardStore.svelte.ts.

import { BoardStore } from './boardStore.svelte.js';
import { PrologueChannel } from './channel.js';
import { RoundStore } from './roundStore.svelte.js';

export interface PrologueTable {
	readonly rounds: RoundStore;
	readonly events: PrologueChannel;
	readonly board: BoardStore;
}

export function createPrologueTable(): PrologueTable {
	return { rounds: new RoundStore(), events: new PrologueChannel(), board: new BoardStore() };
}
