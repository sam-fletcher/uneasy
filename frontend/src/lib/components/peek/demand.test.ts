import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import DemandCard from './DemandCard.svelte';
import { demandLineFacts } from '../plans/demand/demandLine';
import { NAME, PLAYERS, SEAT, withDemand } from '../plans/standInFixture';
import { text } from '#lib/testing/html.js';

/*
 * The card every red demand hand opens (owner, 2026-12-19, "Every hand opens the same card"): the
 * Make Demands winner's name and the four rows of the open finished line, with no sentence. Opening
 * and closing it is e2e (tests/e2e/demand_hand.spec.ts); this pins what it holds.
 */

const PLAN_ID = 9;
const plan = { id: PLAN_ID, plan_type: 'spread_rumors', preparer_id: SEAT.preparer, status: 'resolving' };
const plans = [plan, ...withDemand(PLAN_ID)] as never[];
const facts = demandLineFacts(plan as never, plans as never)!;

describe("the demand's card", () => {
	const card = () => render(DemandCard as Component<any>, { props: { facts, players: PLAYERS } }).body;
	const rows = (html: string) => [...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
	const plain = (html: string) =>
		html
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ');

	it("is headed by the Make Demands winner's demand, not the keeper's or the preparer's", () => {
		// withDemand drafts the demand from the keeper's seat: the keeper is also the Make Demands winner.
		expect(plain(card().split('data-peek-body')[0])).toContain(`${NAME[facts.demanderID as 3]}'s demand`);
	});

	it('lists the four draws and who holds each, the rows the open finished line draws (DemandRows)', () => {
		expect(rows(card())).toEqual(
			facts.rows.map((r) => `${r.label} ${r.na ? 'N/A' : NAME[r.holderID as 1 | 2 | 3 | 4]}`),
		);
		expect(rows(card())).toHaveLength(4);
	});

	it('holds no sentence: only the title and the rows', () => {
		const body = card().split('data-peek-body')[1];
		expect(body).not.toContain('<p');
	});

	it('has nothing to press or open', () => {
		expect(card()).not.toMatch(/<button|role="button"/);
	});
});
