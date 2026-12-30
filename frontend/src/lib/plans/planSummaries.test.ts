import { describe, expect, it } from 'vitest';
import { PLAN_SHORT } from '#lib/components/plans/shared.js';
import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS } from './planSummaries';
import type { PlanType } from '#lib/api/index.js';

/*
 * The owner edits the sentences in planSummaries.ts by hand, so nothing here reads them: these
 * check that every plan still has its parts, and one thing about the words.
 */

const PLANS = Object.keys(PLAN_SHORT) as PlanType[];

/** Words the app never says to players. Matched whole, plural included. */
const BANNED = /\b(status|statuses|tokens?|tracks?|sheets?)\b/i;

describe('every plan has a summary', () => {
	it('has a fiction line, an Involves line and one to three outcome lines, none blank', () => {
		for (const plan of PLANS) {
			const summary = PLAN_SUMMARIES[plan];
			expect(summary, plan).toBeDefined();
			expect(summary.fiction.trim(), `${plan}: fiction`).not.toBe('');
			expect(summary.involves.trim(), `${plan}: involves`).not.toBe('');
			expect(summary.outcomes.length, `${plan}: outcome lines`).toBeGreaterThanOrEqual(1);
			expect(summary.outcomes.length, `${plan}: outcome lines`).toBeLessThanOrEqual(3);
			for (const line of summary.outcomes) {
				expect(line.label.trim(), `${plan}: an outcome's label`).not.toBe('');
				expect(line.text.trim(), `${plan}: the ${line.label} line`).not.toBe('');
			}
		}
	});

	it('gives each outcome line its own label, which is also what tells the lines apart', () => {
		for (const plan of PLANS) {
			const { involves, delay } = PLAN_SUMMARY_LABELS;
			const labels = [involves, delay, ...PLAN_SUMMARIES[plan].outcomes.map((o) => o.label)];
			expect(new Set(labels).size, `${plan}: two lines share a label`).toBe(labels.length);
		}
	});

	it('leaves no label blank', () => {
		for (const [key, label] of Object.entries(PLAN_SUMMARY_LABELS)) expect(label.trim(), key).not.toBe('');
	});
});

describe('the words', () => {
	it('never say "status", "token", "track" or "sheet"', () => {
		const strings = [
			...Object.entries(PLAN_SUMMARY_LABELS).map(([key, text]) => [`PLAN_SUMMARY_LABELS.${key}`, text]),
			...PLANS.flatMap((plan) => {
				const { fiction, involves, outcomes } = PLAN_SUMMARIES[plan];
				return [
					[`${PLAN_SHORT[plan]}, fiction`, fiction],
					[`${PLAN_SHORT[plan]}, involves`, involves],
					...outcomes.flatMap((o) => [
						[`${PLAN_SHORT[plan]}, a label`, o.label],
						[`${PLAN_SHORT[plan]}, the ${o.label} line`, o.text],
					]),
				];
			}),
		];
		const found = strings.flatMap(([where, text]) => {
			const word = BANNED.exec(text)?.[0];
			return word ? [`${where} says "${word}"`] : [];
		});
		expect(found, 'words the app never says to players, in lib/plans/planSummaries.ts').toEqual([]);
	});
});
