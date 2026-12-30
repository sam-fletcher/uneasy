import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PlanCard from './PlanCard.svelte';
import HelpContent from '#lib/components/HelpContent.svelte';
import { PEEK_LAYER_KEY } from '#lib/peek/assetPeek.svelte.js';
import { PLAN_DELAY, PLAN_SHORT, TRACK_ORDER } from '#lib/components/plans/shared.js';
import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS as L } from '#lib/plans/planSummaries.js';
import { text } from '#lib/testing/html.js';

/*
 * A plan's name in Help's Plans tab and the card of its summary (DECISIONS "Plan summaries",
 * 2026-12-15). Every expected word is read from lib/plans/planSummaries.ts, so an edit there breaks
 * nothing here. Rendered through svelte/server (no DOM): pressing a name is e2e (help_marks.spec.ts).
 */

const PLANS = [...TRACK_ORDER.power, ...TRACK_ORDER.knowledge, ...TRACK_ORDER.esteem];
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
/** The words as a player reads them: rendered HTML writes & and < as entities, and the owner may
 *  type either into a sentence. */
const read = (html: string) => text(html).replaceAll('&lt;', '<').replaceAll('&amp;', '&');
const card = (planType: string) => render(PlanCard, { props: { planType } as never }).body;
/** The Delay line: the number from PLAN_DELAY, or words for the three with no number. */
const delayText = (plan: (typeof PLANS)[number]) => {
	if (PLAN_DELAY[plan] >= 0) return `${PLAN_DELAY[plan]} ${L.delayRows}`;
	return plan === 'make_demands' ? L.delayBeforeTarget : L.delayByVote;
};

describe("a plan's card", () => {
	it("shows the plan's own name, fiction line, and its Involves, Delay and outcome lines, all of it", () => {
		for (const plan of PLANS) {
			const out = card(plan);
			const words = read(out);
			const summary = PLAN_SUMMARIES[plan];
			expect(words, plan).toContain(PLAN_SHORT[plan]);
			expect(words, plan).toContain(flat(summary.fiction));
			const lines = [
				{ label: L.involves, text: summary.involves },
				{ label: L.delay, text: delayText(plan) },
				...summary.outcomes,
			];
			const pairs = [...out.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*(?:<!--[^>]*-->\s*)*<dd[^>]*>([\s\S]*?)<\/dd>/g)];
			expect(
				pairs.map((m) => [read(m[1]), read(m[2])]),
				plan,
			).toEqual(lines.map((l) => [flat(l.label), flat(l.text)]));
			// Nothing to open or switch.
			expect(out, plan).not.toMatch(/<button|role="tab"/);
		}
	});
});

describe("Help's plan names", () => {
	const plansTab = (context: Map<symbol, unknown>) =>
		render(HelpContent as never, { props: { onFeedback: () => {}, tab: 'plans' }, context } as never).body;
	const links = (out: string) =>
		[...out.matchAll(/<span[^>]*data-plan-peek[^>]*>([\s\S]*?)<\/span>/g)].map((m) => m[0]);

	it('are all twelve pressable inside a sheet, each shut, in the grid’s order', () => {
		// The sheet provides the layer. No table data: Help opens on the landing page too.
		const found = links(plansTab(new Map<symbol, unknown>([[PEEK_LAYER_KEY, Symbol('layer')]])));
		expect(found.map((l) => text(l))).toEqual(PLANS.map((p) => PLAN_SHORT[p]));
		for (const link of found) {
			expect(link).toContain('role="button"');
			expect(link).toContain('tabindex="0"');
			// What keeps a copy's guard from disabling it (copyGuard.ts).
			expect(link).toContain('aria-expanded="false"');
		}
	});

	it('are plain names where no card can be drawn', () => {
		const out = plansTab(new Map());
		expect(links(out)).toHaveLength(0);
		for (const plan of PLANS) expect(text(out)).toContain(PLAN_SHORT[plan]);
	});
});
