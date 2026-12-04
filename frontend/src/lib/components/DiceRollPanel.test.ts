import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { rollDraft } from '$lib/rollDraft.svelte';
import DiceRollPanel from './DiceRollPanel.svelte';
import type { DiceRollDie, RollIntent, RollParticipant } from '$lib/api';
import { aHeading } from '$lib/stepHeadingTestKit';
import type { StepHeading } from '$lib/stepHeading';

// The footer tally counts players by side. It once counted dice in each pool, so the
// actor's two base dice read as "2 aid" and a player who had picked
// interfere but not yet committed a die read as "0 interfere".

const ACTOR = 2;
const players = [
	{ id: 1, display_name: 'otto' },
	{ id: 2, display_name: 'wren' },
	{ id: 3, display_name: 'pia' },
	{ id: 4, display_name: 'quin' },
] as never;

let nextDie = 1;
const die = (player_id: number, extra: Partial<DiceRollDie> = {}): DiceRollDie =>
	({
		id: nextDie++, roll_id: 9, player_id, is_interference: false,
		leveraged_asset_id: null, face: null, is_cancelled: false,
		cancelled_by_die_id: null, ...extra,
	}) as DiceRollDie;
const baseDice = () => [die(ACTOR), die(ACTOR)];

const participant = (player_id: number, intent: RollIntent | null, is_ready = false) =>
	({ roll_id: 9, player_id, intent, is_ready }) as RollParticipant;

function footer(participants: RollParticipant[], dice: DiceRollDie[]): string {
	const { body } = render(DiceRollPanel, {
		props: {
			roll: {
				id: 9, game_id: 1, plan_id: 1, row_number: 5, is_shake_up: false,
				actor_id: ACTOR, difficulty: 2, adjusted_difficulty: null,
				result: null, outcome: null, stage: 'leverage',
			} as never,
			dice,
			votes: [],
			participants,
			bankedDice: [],
			assets: [],
			currentPlayerID: 4,
			players,
		},
	});
	const m = body.match(/<p class="footer-summary[^"]*">([\s\S]*?)<\/p>/);
	if (!m) throw new Error('no footer summary rendered');
	return m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
}

describe('DiceRollPanel footer tally', () => {
	it('counts a side picked before any die is committed', () => {
		const text = footer(
			[participant(1, 'interfere'), participant(ACTOR, 'aid'), participant(3, 'aid'), participant(4, 'aid')],
			baseDice(),
		);
		expect(text).toBe('3 aid · 1 interfere');
	});

	it('counts players, not dice, once dice are committed', () => {
		const text = footer(
			[participant(1, 'interfere', true), participant(ACTOR, 'aid'), participant(3, 'aid')],
			[
				...baseDice(),
				die(3, { leveraged_asset_id: 50 }), die(3, { leveraged_asset_id: 51 }),
				die(1, { is_interference: true, leveraged_asset_id: 60 }),
				die(1, { is_interference: true, leveraged_asset_id: 61 }),
				die(1, { is_interference: true, leveraged_asset_id: 62 }),
			],
		);
		expect(text).toBe('2 aid · 1 interfere');
	});

	it('counts the actor as aid and an undecided player on neither side', () => {
		const text = footer(
			[participant(1, null), participant(ACTOR, null), participant(3, null, true)],
			baseDice(),
		);
		expect(text).toBe('1 aid · 0 interfere');
	});
});

// The Ready footer's last sentence: the one player still to ready is told that
// pressing Ready rolls the dice. Everyone else, and every watcher, reads nothing new.
describe('DiceRollPanel: "Readying now rolls the dice."', () => {
	const SENTENCE = 'Readying now rolls the dice.';

	it('says it to the last player still to ready', () => {
		const html = plain(panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
		}));
		expect(html).toContain(SENTENCE);
	});

	it('says nothing to a player who is not the last to ready', () => {
		// Pia has not readied either, so otto is not the last.
		const html = plain(panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, null, false)],
		}));
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing to a watcher, even when everyone else has readied', () => {
		const html = plain(panel({
			currentPlayerID: 4,
			participants: [participant(ACTOR, 'aid', true), participant(1, null, true), participant(3, 'aid', true)],
		}));
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing once the viewer has readied: the way back is Unready', () => {
		const html = plain(panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, 'aid', true), participant(1, 'aid', true), participant(3, 'aid', true)],
		}));
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing while the viewer owes a Make Demands decision, as there is no Ready to press', () => {
		const html = plain(panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
			heldDecisions: ['how many of {p2}’s assets go onto the roll'],
		}));
		expect(html).not.toContain(SENTENCE);
	});

	it('keeps the Opposing leverages line under the Ready button', () => {
		const html = plain(panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
		}));
		expect(html).toContain('Opposing leverages will unready you.');
	});
});

// ── The roll as a step ───────────────────────────────────────────────────────
// Open, it is the open step (heading, a sentence, "For" and "Against", then the
// controls); resolved, it is one finished line. It draws the die mark, never the
// emoji, and a choice (aid or interfere) wears no meaning colour.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Stage = 'decide_vote' | 'voting' | 'leverage' | 'resolved';

function panel(
	over: { stage?: Stage; currentPlayerID?: number; dice?: DiceRollDie[]; participants?: RollParticipant[]; outcome?: 'make' | 'mar' | null; heading?: StepHeading | null; heldDecisions?: string[]; assets?: unknown[] } = {},
): string {
	const { body } = render(DiceRollPanel, {
		props: {
			roll: {
				id: 9, game_id: 1, plan_id: 1, row_number: 5, is_shake_up: false,
				actor_id: ACTOR, difficulty: 3, adjusted_difficulty: null,
				result: over.stage === 'resolved' ? 2 : null, outcome: over.outcome ?? null,
				stage: over.stage ?? 'leverage',
			} as never,
			dice: over.dice ?? baseDice(),
			votes: [],
			participants: over.participants ?? [participant(ACTOR, null), participant(1, null), participant(3, null)],
			bankedDice: [],
			assets: (over.assets ?? []) as never,
			currentPlayerID: over.currentPlayerID ?? 1,
			players,
			heading: over.heading ?? null,
			heldDecisions: over.heldDecisions ?? [],
		},
	});
	return body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
}

/** The words, with each player's name span unwrapped: the name is drawn in its colour (a span of
 *  its own), and these tests read the sentence around it. */
const plain = (html: string) => html.replace(/<span class="player-name[^"]*"[^>]*>(?:<svg[\s\S]*?<\/svg>)?(?:<span class="player-name-text">)?([^<]*)(?:<\/span>)?<\/span>/g, '$1');
const coloured = (name: string) =>
	new RegExp(`<span class="player-name"[^>]*--player-name-color: #[0-9A-Fa-f]{6}[^>]*>${name}</span>`);

describe('DiceRollPanel as a step', () => {
	it('open, it is a region named for the roll with the heading first', () => {
		const html = panel({ heading: aHeading('the roll', { yours: false }) });
		expect(html).toContain('aria-label="Dice roll"');
		expect(html.indexOf('The roll</span>')).toBeLessThan(plain(html).indexOf('wren rolls two dice against difficulty 3'));
	});

	it('says what is being rolled in a sentence', () => {
		expect(plain(panel())).toContain('wren rolls two dice against difficulty 3.');
	});

	it('draws the actor\'s name in their colour, in the sentence and in the roster', () => {
		const html = panel();
		expect(html).toMatch(coloured('wren'));
		// The roster names everyone with their shape; the sentence names the actor without one.
		expect(html.match(/class="player-name"/g)?.length).toBeGreaterThanOrEqual(1);
		expect(html.match(/class="player-name labelled"/g)?.length).toBe(3);
	});

	it('a Shake-Up roll adds no sentence of its own: the Shake-Up screen already says it', () => {
		const { body } = render(DiceRollPanel, {
			props: {
				roll: {
					id: 9, game_id: 1, plan_id: null, row_number: 14, is_shake_up: true, shake_up_category: 'esteem',
					actor_id: ACTOR, difficulty: 0, adjusted_difficulty: null,
					result: null, outcome: null, stage: 'leverage',
				} as never,
				dice: baseDice(), votes: [], participants: [participant(ACTOR, null)], bankedDice: [],
				assets: [], currentPlayerID: 1, players,
			},
		});
		expect(body).not.toContain('roll-brief');
		expect(body).not.toContain('earns one token');
	});

	it('draws the die mark for an unrolled die, never the emoji', () => {
		const html = panel();
		expect(html).not.toContain('🎲');
		expect(html).toContain('class="die-mark');
		expect(html).toMatch(/role="img" aria-label="wren's die/);
	});

	it('labels the dice "For" and "Against" only when there is a second group to tell apart', () => {
		const alone = panel();
		expect(alone).not.toMatch(/>For</);
		expect(alone).not.toMatch(/>Against</);
		const split = panel({
			dice: [...baseDice(), die(1, { is_interference: true, leveraged_asset_id: 60 })],
		});
		expect(split).toMatch(/>For</);
		expect(split).toMatch(/>Against</);
		// …and the interfering die is named as such.
		expect(split).toContain("otto's die, interfering");
	});

	it('resolved, it is one finished line that opens to show the dice', () => {
		const html = panel({ stage: 'resolved', outcome: 'make' });
		expect(html).toContain('aria-expanded="false"');
		expect(html).toMatch(/Rolled\s*<span class="status-word success">Make<\/span>/);
		expect(html).toContain('2 distinct faces, difficulty 3');
		// Shut: neither the open step's controls nor the dice are drawn.
		expect(html).not.toContain('aria-label="Dice roll"');
		expect(html).not.toContain('die-tile');
	});

	it('a mar is danger beside its word, a make is success beside its word', () => {
		expect(panel({ stage: 'resolved', outcome: 'mar' })).toMatch(/status-word danger">Mar</);
		expect(panel({ stage: 'resolved', outcome: 'make' })).toMatch(/status-word success">Make</);
	});

	it('names the main button for what it commits: Pass, or Roll for the roller', () => {
		// Not the actor, nothing drafted: the way through is to pass.
		expect(panel({ currentPlayerID: 1 })).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
		// The actor's move is the roll itself.
		expect(panel({ currentPlayerID: ACTOR })).toMatch(/action-btn primary"[^>]*>\s*Roll\s*</);
	});

	// Round 16: a copy is 1:1. The step "call a difficulty vote?" is the roller's, so everyone else
	// sees the roller's two buttons, greyed out, in place of the old blank under the heading.
	it('draws the roller\'s vote buttons to everyone, live for the roller and greyed out for the rest', () => {
		const own = panel({ stage: 'decide_vote', currentPlayerID: ACTOR });
		const watcher = panel({ stage: 'decide_vote', currentPlayerID: 1 });
		for (const html of [own, watcher]) {
			expect(html).toMatch(/>\s*Call difficulty vote\s*</);
			expect(html).toMatch(/>\s*Skip vote\s*</);
		}
		expect(own).not.toMatch(/<button[^>]*disabled=""[^>]*>\s*Call difficulty vote/);
		expect(watcher).toMatch(/<button[^>]*disabled=""[^>]*>\s*Call difficulty vote/);
		expect(watcher).toMatch(/<button[^>]*disabled=""[^>]*>\s*Skip vote/);
	});

	it('shows aid and interfere as chips a player can press, to everyone but the actor', () => {
		const other = panel({ currentPlayerID: 1 });
		expect(other).toMatch(/class="chip[^"]*"[^>]*>\s*Aid\s*</);
		expect(other).toMatch(/class="chip[^"]*"[^>]*>\s*Interfere\s*</);
		expect(panel({ currentPlayerID: ACTOR })).not.toMatch(/>\s*Interfere\s*</);
	});

	it('a choice wears no meaning colour: the panel never styles aid or interfere green or red', () => {
		const source = readFileSync(join(__dirname, 'DiceRollPanel.svelte'), 'utf8');
		const style = source.slice(source.indexOf('<style>'));
		expect(style).not.toMatch(/color-(success|danger|chip-(green|red))/);
	});

	it('lists who is where as plain lines, not chips', () => {
		const html = panel();
		expect(html).toMatch(/class="plain-list roster[^"]*"/);
		expect(html).not.toContain('class="chip" style');
	});

	// The who-line and the clocks on the chips already say who the roll waits on, so a line
	// per player says each one's side, never whether they have pressed Ready (DECISIONS,
	// Screen anatomy, "Several players acting").
	it('says each player\'s side and dice, and not whether they are ready', () => {
		const html = plain(panel({
			participants: [
				participant(ACTOR, null, true), participant(1, 'interfere', false),
				participant(3, 'aid', true), participant(4, null, true), participant(5, null, false),
			],
		}));
		const roster = html.slice(html.indexOf('plain-list roster'), html.indexOf('footer-summary'));
		expect(roster).toContain('wren · actor');
		expect(roster).toContain('· interfere');
		expect(roster).toContain('· aid');
		expect(roster).toContain('· no dice');
		expect(roster).toContain('· choosing…');
		expect(roster).not.toMatch(/ready/);
	});
});

describe('DiceRollPanel: the notice naming the assets a draft will leverage', () => {
	it('draws each asset italic, joined as a list', () => {
		const mine = (id: number, name: string) =>
			({ id, name, owner_id: 1, asset_type: 'resource', is_leveraged: false, is_destroyed: false, is_main_character: false });
		rollDraft.begin(9);
		rollDraft.assetIds = new Set([70, 71]);
		try {
			const html = panel({ currentPlayerID: 1, assets: [mine(70, 'Lady Merrow'), mine(71, 'The Old Mill')] });
			expect(html).toMatch(/<em class="asset-name">Lady Merrow<\/em> and <em class="asset-name">The Old Mill<\/em> will be leveraged/);
		} finally {
			rollDraft.clearPicks();
		}
	});
});

// A Make Demands winner holding the roll owes a decision first. Their Ready used to
// resolve the roll with the decision unmade, so the server now refuses it, and the
// panel gives them the reminder instead of a button that would only be refused.
describe('DiceRollPanel for a Make Demands winner holding the roll', () => {
	// The reasons are slot text: {p2} is wren, drawn in their colour.
	const held = ['how many of {p2}’s assets go onto the roll'];

	it('shows the decision they owe in place of Ready and Pass', () => {
		const html = panel({ currentPlayerID: 1, heldDecisions: held });
		expect(plain(html)).toContain('The roll waits for your Make Demands choice: how many of wren’s assets go onto the roll. Make it in the Demand section; Ready comes after.');
		expect(html).toMatch(coloured('wren'));
		expect(html).not.toMatch(/action-btn primary/);
		expect(html).not.toMatch(/>\s*Pass\s*</);
		// And no line sending them to pass, which they cannot do yet.
		expect(html).not.toContain('or pass');
	});

	it('joins two decisions held by one winner', () => {
		const html = panel({ currentPlayerID: 1, heldDecisions: [...held, 'keep or change who the plan is aimed at'] });
		expect(plain(html)).toContain('how many of wren’s assets go onto the roll and keep or change who the plan is aimed at');
	});

	it('leaves everyone else their Pass button', () => {
		const html = panel({ currentPlayerID: 3 });
		expect(html).not.toContain('Make Demands choice');
		expect(html).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
	});
});
