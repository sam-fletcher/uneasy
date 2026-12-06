// Seek Answers: say what was learned, roll, pick options equal to the result, then
// carry the picks out. The picks are open all at once (the panel draws every kind
// still owed), so one kind owed is named and several are "the picks".
//
// A question in flight is the target's to answer (the server's
// `await_question_answer`), and the plan waits on it alone: the actor's other picks are
// refused until it is answered or vetoed (one step at a time).

import { choicesCommitted, parseResolutionData } from '#lib/components/plans/shared.js';
import { countOf, oneOf, type StepLabelFn } from '../stepLabel';

export const seekAnswersStepLabel: StepLabelFn = ({ plan, roll }) => {
	const rd = parseResolutionData(plan);
	const sa = rd.seek_answers ?? {};
	const picks = (rd.make_mar_choices ?? []).map((c) => c.option);
	const committed = choicesCommitted(rd);

	const question = sa.pending_question;
	if (question != null) return 'answer the question';

	if (!(sa.pre_roll_done ?? false) && roll == null && !committed) return 'describe what was learned';
	if (!committed) return 'choose the options';

	// What is still owed, in the order the panel draws it.
	const owed: string[] = [];
	if (countOf(picks, 'break_resource') > (sa.break_resource_done ?? 0)) owed.push('break a resource');
	if (countOf(picks, 'reveal_secret') > (sa.reveal_secret_done ?? 0)) owed.push("learn an asset's secrets");
	if (countOf(picks, 'declare_truth') > (sa.declare_truth_done ?? 0)) owed.push('declare a truth');
	if (countOf(picks, 'ask_question') > (sa.ask_question_done ?? 0)) owed.push('ask a question');
	if ((sa.mar_self_flaws_required ?? 0) > (sa.mar_self_flaws_applied ?? 0)) owed.push('pay the mar penalty');
	return oneOf(owed, 'carry out the picks', 'complete the plan');
};
