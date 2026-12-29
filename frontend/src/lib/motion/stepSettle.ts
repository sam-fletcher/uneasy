// stepSettle.ts — the plan's next step taking the place of yours (owner, 2026-12-27, DECISIONS
// "Motion", "Right after your own move"): when it happens, and the picture of the old one that fades
// out over the new. shared/StepCell.svelte draws it, and stepRise.ts has the new one's rise.
//
// The old body is a copy of its elements, not the component kept alive: nothing a panel does as it
// mounts or leaves (claims, reads, listeners, drafts, focus) happens twice.

/**
 * Whether a change of body moves. `from` and `to` name which body is drawn (each plan's `…Body`,
 * in its shared.ts); '' is no body of the step's own, as while the dice are out, and nothing
 * settles into or out of that. `mine` is this tab's own move, made from a live step.
 */
export function settles(from: string, to: string, mine: boolean): boolean {
	return mine && from !== '' && to !== '' && from !== to;
}

const FIELDS = 'input, textarea, select';

/**
 * The body as it stands, to fade out: out of reach and out of the accessibility tree, with nothing
 * on it that a selector, a label or a radio group could take for the live one's. `wasCopy` keeps a
 * watcher's copy faded, which it loses outside its `data-watching` box.
 */
export function leavingCopy(body: HTMLElement, wasCopy: boolean): HTMLElement {
	const ghost = body.cloneNode(true) as HTMLElement;
	for (const el of [ghost, ...ghost.querySelectorAll('*')]) {
		for (const attr of ['id', 'name', 'for', 'data-watching', 'data-own', 'data-dimming']) el.removeAttribute(attr);
	}
	// A clone carries the markup's values, not what has been typed or ticked since.
	const typed = body.querySelectorAll<HTMLInputElement>(FIELDS);
	ghost.querySelectorAll<HTMLInputElement>(FIELDS).forEach((field, i) => {
		field.value = typed[i].value;
		field.checked = typed[i].checked;
	});
	ghost.classList.remove('step-rising', 'step-after-old');
	ghost.classList.add('step-ghost');
	ghost.classList.toggle('was-copy', wasCopy);
	ghost.inert = true;
	ghost.setAttribute('aria-hidden', 'true');
	return ghost;
}
