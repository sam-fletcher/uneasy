// picks.svelte.ts
// The artifacts the preparer has ticked to invoke but not yet cast.
//
// It is made by the panel, not by the pre-roll step, because the difficulty meter reads it:
// the meter sits above the steps and moves as the preparer ticks (max(knowledge rank,
// number invoked)), so the count has to live where both can see it.

export class InvokePicks {
	selected = $state<number[]>([]);
}
