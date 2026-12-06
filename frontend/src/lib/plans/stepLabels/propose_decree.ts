// Propose Decree: a council forms round the preparer's text, the signatory calls the
// roll, then the law is written (a mar's council amends it in turn), the signatory
// places an addendum and the preparer enacts it. The server names who is owed at
// each of these (ResolvingWaitees); this says what.
//
// The game waits on one step at a time: the preparer states the decree first, alone
// ("state the decree"); only once the debate is open do the other players owe "join
// or decline", and the signatory is only named once every decision is in.

import { parseProposeDecreeData } from '#lib/plans/resolutionData/propose_decree.js';
import type { StepLabelFn } from '../stepLabel';

export const proposeDecreeStepLabel: StepLabelFn = ({ plan, roll, acting }) => {
	const pd = parseProposeDecreeData(plan);

	if (!pd.outcome) {
		// A roll with no outcome applied yet is the moment between the dice landing
		// and the server recording the result; there is nothing for a player to do.
		if (roll != null) return null;
		if (!pd.debate_started) return 'state the decree';
		return pd.signatory_id != null && acting.includes(pd.signatory_id)
			? 'end the debate'
			: 'join or decline the council';
	}

	const amended = pd.amended_by ?? [];
	if ((pd.amendment_order ?? []).some((id) => !amended.includes(id))) return 'amend the law';
	if (!pd.addendum_placed) return 'place the addendum';
	return pd.law_id == null ? 'enact the law' : null;
};
