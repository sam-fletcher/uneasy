// handOffContext.ts — the table page's hand-off gate (lib/handOff), for the reads that components
// below it make for themselves. Kept apart so handOff stays free of Svelte.

import { getContext, setContext } from 'svelte';
import type { StepRead } from './handOff.js';

const KEY = Symbol('landRead');
type LandRead = (read: StepRead) => void;

export function provideLandRead(land: LandRead) {
	setContext(KEY, land);
}

/** Where a read's answer about what the step is drawn from goes. A component drawn with no table
 *  page above it (a test, the style guide) applies it at once. */
export function useLandRead(): LandRead {
	return getContext<LandRead | undefined>(KEY) ?? ((read) => read.apply());
}
