<!-- Rumors/StateRumor.svelte
  Pre-roll: the preparer states the rumor and how it is spreading; the server posts it
  for the table and only then opens the roll. Stating a secret rumor makes it public.

  OnResolve parks the plan with no roll. The preparer's narration is posted for the
  table — who read it to decide whether to help or interfere — and only then does the
  roll open. Mounted for as long as the step is open (the panel shows it while
  nothing says it is done).
-->
<script lang="ts">
	import { castSpreadRumorsRoll, getSecrets, type Plan } from '#lib/api/index.js';
	import { parseSpreadRumorsData } from '#lib/plans/resolutionData/spread_rumors.js';
	import PreRollStep from '../shared/PreRollStep.svelte';
	import type { PlanContext } from '../types';
	import { shouldFetchSecretDraft } from './shared';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let {
		ctx,
		plan,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Deliberately its own derived values and not the panel's scene: the effect below
	// must re-run when the plan or who is looking changes, and not when some other part
	// of the table does.
	const srData = $derived(parseSpreadRumorsData(plan));
	const isPreparer = $derived(currentPlayerID === plan.preparer_id);

	// The draft to start the "rumor" field from. A kept-secret rumor's draft lives in
	// a Secret, not the (blanked) public note; the preparer, its author, can read it
	// through the ordinary grant-checked secrets endpoint. Nobody else ever sees it.
	// Fetched once per plan. A revision of the secret (secret.revised) changes only this
	// starting text, so one made while the field is open needn't reach it (owner, 2026-12-12):
	// the preparer states the rumor here anyway.
	let secretDraft = $state<string | null>(null);
	$effect(() => {
		const holder = srData.secret_asset_id;
		const secretID = srData.secret_id;
		// Never in a watcher's copy: the draft is the actor's, and a copy of a text step shows
		// the box empty (resolution has no live drafts; round 16).
		if (
			!shouldFetchSecretDraft(ctx.copy ?? false, isPreparer, srData.is_secret ?? false) ||
			holder == null ||
			secretID == null
		)
			return;
		let stale = false;
		getSecrets(holder)
			.then((r) => {
				if (!stale) secretDraft = r.secrets.find((x) => x.id === secretID)?.text ?? null;
			})
			.catch(() => {
				/* no draft to offer: the field simply starts blank */
			});
		return () => {
			stale = true;
		};
	});
	const rumorDraft = $derived(plan.preparation_notes ?? secretDraft);
	// A rumor left "At the roll" has nothing to edit, and a secret one has nothing until it
	// has loaded (never, in a copy), so the prompt offers the draft only when there is one.
	const prompt = $derived(
		"State the rumor you plan to spread and explain how you're spreading it." +
			(rumorDraft?.trim() ? ' You can edit your draft.' : ''),
	);

	let preRollBusy = $state(false);
	async function submitPreRoll(p: Plan, values: Record<string, string>, sent: () => void) {
		if (preRollBusy) return;
		preRollBusy = true;
		error = '';
		try {
			const res = await castSpreadRumorsRoll(p.id, (values.rumor ?? '').trim(), (values.how ?? '').trim());
			sent();
			if (res.roll) ctx.onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not open the roll.';
		} finally {
			preRollBusy = false;
		}
	}
</script>

<!-- "You can edit your draft." (in `prompt`) stands in for the shared step's line about the
     preparation note, so the link sits alone under the rumor (owner, 2026-12-12, DECISIONS
     "Laws, rumors and tones while writing", board LR5-02). -->
<PreRollStep
	title="Spread the rumor"
	{prompt}
	fields={[
		{
			key: 'rumor',
			label: 'The rumor',
			placeholder: 'What are people about to be told?',
			draft: rumorDraft,
			rows: 3,
			max: TEXT_LIMITS.NARRATIVE,
			onRecord: true,
			draftLine: false,
		},
		{
			key: 'how',
			label: 'How you are spreading it',
			placeholder: 'Letting it slip in taverns? Whispering it in ears around court?',
			rows: 3,
			max: TEXT_LIMITS.NARRATIVE,
		},
	]}
	canAct={isPreparer}
	busy={preRollBusy}
	{ctx}
	step={`${plan.id}:preroll`}
	onSubmit={(v, sent) => submitPreRoll(plan, v, sent)}
/>
