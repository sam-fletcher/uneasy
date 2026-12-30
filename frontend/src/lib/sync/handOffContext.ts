// handOffContext.ts — the table page's hand-off gate (lib/sync/handOff), for the reads that components
// below it make for themselves. Kept apart so handOff stays free of Svelte.

import { getContext, onDestroy, setContext } from 'svelte';
import type { HandOffDeps, StepRead } from './handOff.js';

const KEY = Symbol('landRead');
type LandRead = (read: StepRead) => void;
const IDLE = Symbol('handOffIdle');
type Idle = () => Promise<void>;

export function provideLandRead(land: LandRead, idle: Idle) {
	setContext(KEY, land);
	setContext(IDLE, idle);
}

type ReadAhead = NonNullable<HandOffDeps['readAhead']>;
const AHEAD = Symbol('readAhead');
/** What the table page asks, of a row state about to be applied, whether anything below must be read first. */
export interface ReadAheadSlot {
	current: ReadAhead | null;
}

/** The page makes the slot (it owns the gate); the components below fill it. */
export function provideReadAhead(): ReadAheadSlot {
	const slot: ReadAheadSlot = { current: null };
	setContext(AHEAD, slot);
	return slot;
}

/** A component that draws from reads of its own says here what a row state needs read before it is drawn
 *  (lib/sync/handOff.ts, `readAhead`), for as long as it is on the page. A no-op with no table page above it. */
export function useReadAhead(read: ReadAhead) {
	const slot = getContext<ReadAheadSlot | undefined>(AHEAD);
	if (!slot) return;
	slot.current = read;
	onDestroy(() => {
		if (slot.current === read) slot.current = null;
	});
}

/** Resolves once no move's frame is waiting to be drawn (lib/sync/handOff.ts, `idle`): at once with no table
 *  page above. */
export function useHandOffIdle(): Idle {
	return getContext<Idle | undefined>(IDLE) ?? (() => Promise.resolve());
}

/** Where a read's answer about what the step is drawn from goes. A component drawn with no table
 *  page above it (a test, the style guide) applies it at once. */
export function useLandRead(): LandRead {
	return getContext<LandRead | undefined>(KEY) ?? ((read) => read.apply());
}
