import { describe, expect, it } from 'vitest';
import type { PlanEligibilityResponse } from '#lib/api/index.js';
import { EligibilityLoader, eligibilityInputsKey } from './planEligibility';

function answer(tag: string): PlanEligibilityResponse {
	return {
		player_id: 1,
		eligible: [],
		ineligible: [{ plan_type: 'make_war', category: 'power', code: 'attempted', reason: tag }],
	};
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
	const calls: { resolve: (r: PlanEligibilityResponse) => void; reject: (e: Error) => void }[] = [];
	const shown = { data: null as PlanEligibilityResponse | null, error: '' };
	const loader = new EligibilityLoader(
		() => new Promise((resolve, reject) => calls.push({ resolve, reject })),
		(d) => {
			shown.data = d;
		},
		(e) => {
			shown.error = e;
		},
	);
	return { calls, shown, loader };
}
const tag = (s: { data: PlanEligibilityResponse | null }) => s.data?.ineligible[0].reason;

describe('the eligibility loader', () => {
	it('keeps the old answers on screen while a refetch is in flight, then swaps them', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		calls[0].resolve(answer('before'));
		await tick();

		void loader.load(); // the plans changed under the same step
		expect(tag(shown)).toBe('before'); // no blank flash
		calls[1].resolve(answer('after'));
		await tick();
		expect(tag(shown)).toBe('after');
	});

	it('reset forgets the answers, and a request still in flight cannot bring them back', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		loader.reset(); // another row
		expect(shown.data).toBeNull();
		calls[0].resolve(answer("the last row's"));
		await tick();
		expect(shown.data).toBeNull();
	});

	it('drops a slow answer that lands after a newer one', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		void loader.load();
		calls[1].resolve(answer('newer'));
		await tick();
		calls[0].resolve(answer('older, late'));
		await tick();
		expect(tag(shown)).toBe('newer');
	});

	it('a reread that fails over good answers leaves them and says nothing', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		calls[0].resolve(answer('held'));
		await tick();
		void loader.reread();
		expect(tag(shown)).toBe('held');
		calls[1].reject(new Error('Failed to fetch'));
		await tick();
		expect(tag(shown)).toBe('held');
		expect(shown.error).toBe('');
	});

	it('a reread that overtakes a changed-inputs load reports its failure', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		calls[0].resolve(answer('before the war fell through'));
		await tick();
		void loader.load(); // the plans changed
		void loader.reread(); // and the page announced its reload
		calls[2].reject(new Error('Failed to fetch'));
		await tick();
		expect(shown.error).toBe('Failed to fetch');
	});

	it('a reread with nothing held reports its failure', async () => {
		const { calls, shown, loader } = setup();
		void loader.reread();
		calls[0].reject(new Error('Failed to fetch'));
		await tick();
		expect(shown.error).toBe('Failed to fetch');
	});

	it('a reread keeps a shown error until its answer lands, then clears it', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		calls[0].reject(new Error('Failed to fetch'));
		await tick();
		void loader.reread();
		expect(shown.error).toBe('Failed to fetch');
		calls[1].resolve(answer('at last'));
		await tick();
		expect(shown.error).toBe('');
		expect(tag(shown)).toBe('at last');
	});

	it('reports a failure, and a later load clears it', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		calls[0].reject(new Error('Failed to fetch'));
		await tick();
		expect(shown.error).toBe('Failed to fetch');
		void loader.load();
		expect(shown.error).toBe('');
		calls[1].resolve(answer('ok'));
		await tick();
		expect(tag(shown)).toBe('ok');
	});
});

describe('answers the row state brought', () => {
	const inputs = 'plans and tokens';

	it('stay when a later row state comes without them, and are checked in silence', async () => {
		const { calls, shown, loader } = setup();
		loader.keep(answer('sent'), inputs);
		void loader.ask(inputs);
		expect(tag(shown)).toBe('sent');
		calls[0].reject(new Error('down'));
		await tick();
		expect(tag(shown)).toBe('sent');
		expect(shown.error).toBe('');

		void loader.ask(inputs);
		calls[1].resolve(answer('fresh'));
		await tick();
		expect(tag(shown)).toBe('fresh');
	});

	it('are asked for out loud when what they were computed from has changed', async () => {
		const { calls, shown, loader } = setup();
		loader.keep(answer('sent'), inputs);
		void loader.ask('a plan fell through');
		calls[0].reject(new Error('down'));
		await tick();
		expect(shown.error).toBe('down');
	});

	it('beat a request still in flight', async () => {
		const { calls, shown, loader } = setup();
		void loader.load();
		loader.keep(answer('sent'), inputs);
		calls[0].resolve(answer('older, late'));
		await tick();
		expect(tag(shown)).toBe('sent');
	});

	it('are not taken again once their step is left', async () => {
		const { calls, shown, loader } = setup();
		const old = answer("the last step's");
		loader.keep(old, inputs);
		loader.reset();
		loader.keep(old, 'the new step'); // the old row state, still in the page
		expect(shown.data).toBeNull();
		void loader.ask('the new step');
		calls[0].reject(new Error('down'));
		await tick();
		expect(shown.error).toBe('down');

		loader.keep(answer("this step's"), 'the new step');
		expect(tag(shown)).toBe("this step's");
		expect(shown.error).toBe('');
	});
});

describe('what makes the answers stale within a step', () => {
	const base = {
		plans: [{ id: 5, status: 'pending' as const }],
		planTokens: [{ plan_type: 'make_war' as const, player_id: 1 }],
		suppressPrep: false,
		endingMode: 'smooth_landing',
	};
	it('changes when a plan falls through (the delay vote), which is what ATTEMPTED and the marks depend on', () => {
		const after = { ...base, plans: [{ id: 5, status: 'cancelled' as const }], planTokens: [] };
		expect(eligibilityInputsKey(after)).not.toBe(eligibilityInputsKey(base));
	});
	it('changes when the preparation step is hidden for a delay reveal and comes back', () => {
		expect(eligibilityInputsKey({ ...base, suppressPrep: true })).not.toBe(eligibilityInputsKey(base));
	});
	it('changes when a plan is added, and when the ending is settled', () => {
		expect(eligibilityInputsKey({ ...base, plans: [...base.plans, { id: 6, status: 'pending' }] })).not.toBe(
			eligibilityInputsKey(base),
		);
		expect(eligibilityInputsKey({ ...base, endingMode: 'explosive_finale' })).not.toBe(eligibilityInputsKey(base));
	});
	it('is stable when nothing it reads changed', () => {
		expect(eligibilityInputsKey({ ...base, plans: [{ id: 5, status: 'pending' }] })).toBe(eligibilityInputsKey(base));
	});
});
