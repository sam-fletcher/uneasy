import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import BoutExplainer from './BoutExplainer.svelte';
import BoutsLine from './BoutsLine.svelte';

/*
 * The two small pieces of the bouts redesign that sit outside BoutsPhase: the
 * "How a bout works" explainer (the owner's wording, pinned word for word) and
 * the finished line the bouts leave once they end. The screen itself is pinned
 * in planPanelsC.test.ts, and the won / lost / tied logic in shared.test.ts.
 */

const plain = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();
const players = [
	{ id: 1, display_name: 'hal', seat_order: 1 },
	{ id: 2, display_name: 'ivy', seat_order: 2 },
] as never;
const bout = (o: Record<string, unknown>) => ({
	id: 1,
	plan_id: 7,
	bout_number: 1,
	declarer_id: 1,
	declarer_stake_id: 10,
	responder_id: 2,
	responder_stake_id: 20,
	declaration: 'high',
	declarer_die: 3,
	responder_die: 3,
	winner_id: null,
	is_match: false,
	created_at: '',
	resolved_at: 'x',
	...o,
});
const line = (bouts: unknown[]) =>
	plain(render(BoutsLine, { props: { players, preparerID: 1, targetID: 2, bouts: bouts as never } }).body);

describe('How a bout works', () => {
	it('is a shut explainer row by default', () => {
		const html = render(BoutExplainer, { props: { planID: 7 } }).body;
		expect(html).toContain('How a bout works');
		expect(html).toMatch(/aria-expanded="false"/);
	});

	it('keys its body to the plan, so two duels on one page never share an id', () => {
		const body = (planID: number) => render(BoutExplainer, { props: { planID, open: true } }).body;
		expect(body(7)).toContain('duel-bout-help-7');
		expect(body(8)).toContain('duel-bout-help-8');
		expect(body(8)).not.toContain('duel-bout-help-7');
	});

	it("says the owner's words, under the headings in order", () => {
		const text = plain(render(BoutExplainer, { props: { planID: 7, open: true } }).body);
		const at = (s: string) => text.indexOf(s);
		const parts = [
			'You take turns starting each bout.',
			'Winning a bout',
			'Both dice are shown. If you were right, you win and take both dice for later.',
			'Ties',
			"If both dice are equal, they're set aside. The winner of the next bout takes all of those dice too. If the last bout ties, the dice are lost.",
			'The End',
			"When either player runs out of assets, the bouts end. The preparer rolls for a Make with the dice they won, and the opponent's won dice interfere with the roll.",
		];
		parts.forEach((p, i) => {
			expect(at(p), p).toBeGreaterThan(-1);
			if (i > 0) expect(at(p)).toBeGreaterThan(at(parts[i - 1]));
		});
		// "Initiative" is not a word the players are given.
		expect(text).not.toMatch(/initiative/i);
	});
});

describe('the finished line', () => {
	it('says what each side won and what a tie lost, preparer first', () => {
		// hal wins one bout (his 6 and ivy's 2), ivy wins another, then the last bout ties.
		const bouts = [
			bout({ id: 1, declarer_die: 6, responder_die: 2, winner_id: 1 }),
			bout({ id: 2, bout_number: 2, declarer_die: 1, responder_die: 5, winner_id: 2 }),
			bout({ id: 3, bout_number: 3, declarer_die: 4, responder_die: 4, is_match: true }),
		];
		expect(line(bouts)).toBe('Bouts: hal won 2 dice, ivy won 2, 2 lost on a tie');
	});

	it('leaves the tie clause out when no dice were lost', () => {
		const t = line([bout({ declarer_die: 6, responder_die: 2, winner_id: 1 })]);
		expect(t).toBe('Bouts: hal won 2 dice, ivy won no dice');
		expect(t).not.toContain('tie');
	});

	it('counts tied dice a later bout claimed for the winner, and loses none of them', () => {
		const bouts = [
			bout({ id: 1, declarer_die: 4, responder_die: 4, is_match: true }),
			bout({ id: 2, bout_number: 2, declarer_die: 1, responder_die: 5, winner_id: 2 }),
		];
		expect(line(bouts)).toBe('Bouts: hal won no dice, ivy won 4');
	});

	// The line is cut with an ellipsis at 375px and the tie clause is the part cut off,
	// so a line that lost dice opens to the one full sentence about the tie.
	const TIE_SENTENCE = 'The final bout was a tie, so the 2 dice set aside were won by nobody and drop out of the roll.';
	const lineOpen = (bouts: unknown[]) =>
		plain(
			render(BoutsLine, { props: { players, preparerID: 1, targetID: 2, bouts: bouts as never, open: true } }).body,
		);

	it('opens to the full tie sentence when dice were lost, shut by default', () => {
		const bouts = [bout({ id: 1, declarer_die: 4, responder_die: 4, is_match: true })];
		const html = render(BoutsLine, { props: { players, preparerID: 1, targetID: 2, bouts: bouts as never } }).body;
		expect(html).toMatch(/aria-expanded="false"/);
		expect(plain(html)).not.toContain('The final bout was a tie');
		expect(lineOpen(bouts)).toContain(TIE_SENTENCE);
	});

	it('says the tie sentence in full when the preparer won no dice', () => {
		const bouts = [
			bout({ id: 1, declarer_die: 2, responder_die: 6, winner_id: 2 }),
			bout({ id: 2, bout_number: 2, declarer_die: 4, responder_die: 4, is_match: true }),
		];
		const text = lineOpen(bouts);
		expect(text).toBe(`Bouts: hal won no dice, ivy won 2, 2 lost on a tie ${TIE_SENTENCE}`);
	});

	it('is plain text with no disclosure when no dice were lost', () => {
		const html = render(BoutsLine, {
			props: {
				players,
				preparerID: 1,
				targetID: 2,
				bouts: [bout({ declarer_die: 6, responder_die: 2, winner_id: 1 })] as never,
			},
		}).body;
		expect(html).not.toMatch(/aria-expanded/);
	});

	it('names the players in their own colour, as a finished line does', () => {
		const html = render(BoutsLine, { props: { players, preparerID: 1, targetID: 2, bouts: [] as never } }).body;
		expect(html.match(/class="player-name/g)).toHaveLength(2);
	});
});
