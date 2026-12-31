// stepRise.ts — a step rising into its place: a new panel's body as it mounts, and a card's next
// step over the one fading out (stepSettle.ts). The timings are in stepRise.css.
//
// A panel rises only right after the viewer's own move, and only if the step on screen was theirs
// when the move went out (owner, 2026-12-29, "New panels settle in after your own move"). That is
// asked once, above the panels (`provideStepRise`), since the panel that was tapped has gone by the
// time the next one mounts. Where nothing provides it (the Shake-Up, a test), nothing rises, and a
// view that arrives with a phase change has heard no move yet: both are still.

import { getContext, onMount, setContext, untrack } from 'svelte';
import { ownMove } from './ownMove.js';
import { useTableMotion } from './tableMotion.js';
import './stepRise.css';

export interface StepRise {
	/** Whether a panel arriving now should rise. */
	due(): boolean;
	/** For a body drawn after its panel arrives (the code or an answer still on its way): asked as
	 *  the panel arrives, and the returned function answers when the body is drawn, however long
	 *  that took, once. After that it answers as `due` does. */
	later(): () => boolean;
}

/** `follows`: this change follows the viewer's own move, made from their own step. `watching`: the
 *  page is being watched (lib/motion/watchGate.ts). */
export function createStepRise(follows: () => boolean, watching: () => boolean): StepRise {
	const due = () => follows() && watching();
	return {
		due,
		later() {
			let was = due();
			return () => {
				const held = was && watching();
				was = false;
				return held || due();
			};
		},
	};
}

const KEY = Symbol('step-rise');
const STILL: StepRise = createStepRise(
	() => false,
	() => false,
);

/** Once, above the panels that take each other's place. `onCopy` says whether the step on screen is
 *  a watcher's copy, so not the viewer's. */
export function provideStepRise(onCopy: () => boolean): StepRise {
	const gate = useTableMotion();
	let wasMine = false;
	onMount(() => ownMove.onSend(() => (wasMine = !untrack(onCopy))));
	const rise = createStepRise(
		() => wasMine && ownMove.active(),
		() => gate?.watching() ?? false,
	);
	setContext(KEY, rise);
	return rise;
}

export function useStepRise(): StepRise {
	return getContext<StepRise | undefined>(KEY) ?? STILL;
}

/** For what is mounted below, in place of the one from above. */
export function setStepRise(rise: StepRise): void {
	setContext(KEY, rise);
}

/** The latest rise started on each element: only it takes the class off. */
const runs = new WeakMap<HTMLElement, number>();

/** Starts (or starts again) an element's rise. `afterOld`: over an old body that is still fading
 *  out, so it starts once that has mostly gone. Nothing is left on the element afterwards. */
export function playRise(node: HTMLElement, afterOld = false): void {
	node.classList.remove('step-rising', 'step-after-old');
	void node.offsetWidth; // so the class added next starts the animation over
	node.classList.add('step-rising');
	if (afterOld) node.classList.add('step-after-old');
	const run = (runs.get(node) ?? 0) + 1;
	runs.set(node, run);
	void animationsOver(node).then(() => {
		if (runs.get(node) === run) node.classList.remove('step-rising', 'step-after-old');
	});
}

/** Resolves when an element's own animations have ended or been dropped. */
export function animationsOver(node: HTMLElement): Promise<unknown> {
	return Promise.allSettled(node.getAnimations().map((a) => a.finished));
}

/** `{@attach fromAction(riseIn, () => rise.due)}`: a step's panel rises as it mounts, if the answer is yes. */
export function riseIn(node: HTMLElement, drawn: () => boolean) {
	if (drawn()) playRise(node);
}
