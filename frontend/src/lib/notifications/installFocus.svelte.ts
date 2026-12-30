// installFocus.svelte.ts — a keyboard or screen-reader user on "Install" keeps a place when the row
// goes or is redrawn: the button again if there is still one, else `fallback`. Without it they are
// dropped to the top of the page.

import { tick, untrack } from 'svelte';

const INSTALL = '[data-action="install"]';

/** Call while the component is made. `changes` reads whatever can take the row away. */
export function keepInstallFocus(changes: () => unknown, fallback: string) {
	$effect.pre(() => {
		changes();
		untrack(() => {
			if (!document.activeElement?.matches(INSTALL)) return;
			void tick().then(() => {
				if (document.activeElement && document.activeElement !== document.body) return;
				const next = document.querySelector<HTMLElement>(INSTALL) ?? document.querySelector<HTMLElement>(fallback);
				next?.focus({ preventScroll: true });
			});
		});
	});
}
