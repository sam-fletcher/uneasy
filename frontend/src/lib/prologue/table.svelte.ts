// table.svelte.ts — what the Prologue shares across one table's page: the round, and the live
// events. The page makes one per table and gives it to the WebSocket handler (which feeds both)
// and to PrologueView (which reads the round and subscribes). See roundStore.svelte.ts.

import { PrologueChannel } from './channel.js';
import { RoundStore } from './roundStore.svelte.js';

export interface PrologueTable {
	readonly rounds: RoundStore;
	readonly events: PrologueChannel;
}

export function createPrologueTable(): PrologueTable {
	return { rounds: new RoundStore(), events: new PrologueChannel() };
}
