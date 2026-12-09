// claimGate.ts — whose screen the choosing step draws, across the viewer's own claim.
//
// There is no hold on your own screen after you claim: the claim passes the turn on, and the
// next thing you see is the faded copy of the next player's screen (owner, 2026-12-08, "Watching
// and handing off"). The one wrinkle is the claim's own timing. The socket's echo of your claim
// (it carries the turn on) can reach you before the POST's reply does, so while the claim modal is
// open, and while its reply is being applied, the turn has already passed but the claim hasn't
// landed. Without this gate the copy flashed up under the claimer's own open modal and went
// away again when the reply arrived, the flicker #397's review found.
//
// So the copy starts exactly once: when the claim has landed AND the turn has passed, whichever of
// the echo and the reply arrives first.

import type { StepHeading } from '#lib/stepHeading.js';

export interface ClaimGateInput {
	/** The step is one that has a copy (choosing, ordering, a declare with nothing to place). */
	copyStep: boolean;
	/** The viewer's claim modal is open: the POST is in flight, or the viewer is still filling it in. */
	claimOpen: boolean;
	/** The POST has returned and its reply is being applied (the refetch path awaits in between). */
	claimLanding: boolean;
	heading: Pick<StepHeading, 'watching' | 'copyOf'> | null;
}

/** The player whose screen the viewer sees a copy of, or null for the viewer's own screen. */
export function prologueCopyOf({ copyStep, claimOpen, claimLanding, heading }: ClaimGateInput): number | null {
	if (!copyStep || claimOpen || claimLanding) return null;
	return heading?.watching ? heading.copyOf : null;
}
