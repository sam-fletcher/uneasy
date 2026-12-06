// Make Introductions: name the peers (the dice wait for it), roll, then a make owes
// an arrival form per peer and a mar owes an outcome per peer. The plan's last step
// ends it by itself, so "nothing owed" has no label.
//
// The mar runs in order (owner, 2026-12-02): the actor settles every newcomer's fate, and
// only then does anyone write a marginalia that someone ELSE owes (the server's
// `await_introductions_marginalia`; it refuses the writing until every fate is settled).
// So a mar has two states, each with one ask: fates still to settle ("settle each
// newcomer", the actor's), then marginalia still owed ("describe a newcomer", the
// writers'), and the heading never has to say both.

import { choicesCommitted, parseResolutionData } from '#lib/components/plans/shared.js';
import { miPendingArrivals, parseMakeIntroductionsData } from '#lib/plans/resolutionData/make_introductions.js';
import type { StepLabelFn } from '../stepLabel';

export const makeIntroductionsStepLabel: StepLabelFn = ({ plan, roll }) => {
	const mi = parseMakeIntroductionsData(plan);
	const owesArrival = miPendingArrivals(mi).length > 0;

	// A synthetic plan for one delayed traveller: it goes straight to their arrival.
	if (mi.delayed_arrival) return owesArrival ? 'describe the delayed arrival' : null;
	if (mi.make_pending) return owesArrival ? 'describe each arrival' : null;
	if (mi.mar_pending) {
		const outcomes = mi.mar_outcomes ?? [];
		if (outcomes.length < (mi.peer_count ?? 0)) return 'settle each newcomer';
		// Mirrors PendingArrivalAuthors: a fate that hands a peer's marginalia to another
		// player, not yet written.
		return outcomes.some((o) => !o.done && o.author_player_id != null) ? 'describe a newcomer' : null;
	}

	// Before the dice: the preparer names every peer, and finalizing casts the roll.
	const peerCount = mi.peer_count ?? 0;
	const committed = choicesCommitted(parseResolutionData(plan));
	if (roll == null && !committed && peerCount > 0 && (mi.drafts ?? []).length < peerCount) {
		return 'name the new peers';
	}
	return null;
};
