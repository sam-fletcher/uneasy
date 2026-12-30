import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { rollDraft } from '#lib/roll/rollDraft.svelte.js';
import DiceRollPanel from './DiceRollPanel.svelte';
import type { DiceRollDie, RollIntent, RollParticipant } from '#lib/api/index.js';
import { aHeading } from '#lib/table/stepHeadingTestKit.js';
import type { StepHeading } from '#lib/table/stepHeading.js';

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
		id: nextDie++,
		roll_id: 9,
		player_id,
		is_interference: false,
		leveraged_asset_id: null,
		face: null,
		is_cancelled: false,
		cancelled_by_die_id: null,
		...extra,
	}) as DiceRollDie;
const baseDice = () => [die(ACTOR), die(ACTOR)];

const participant = (player_id: number, intent: RollIntent | null, is_ready = false) =>
	({ roll_id: 9, player_id, intent, is_ready }) as RollParticipant;
/** An asset `owner` could still leverage (or one already leveraged, so spent). */
const mine = (id: number, owner: number, over: Record<string, unknown> = {}) => ({
	id,
	name: `asset ${id}`,
	owner_id: owner,
	asset_type: 'resource',
	is_leveraged: false,
	is_destroyed: false,
	is_main_character: false,
	marginalia: [],
	...over,
});

function footer(participants: RollParticipant[], dice: DiceRollDie[]): string {
	const { body } = render(DiceRollPanel, {
		props: {
			roll: {
				id: 9,
				game_id: 1,
				plan_id: 1,
				row_number: 5,
				is_shake_up: false,
				actor_id: ACTOR,
				difficulty: 2,
				adjusted_difficulty: null,
				result: null,
				outcome: null,
				stage: 'leverage',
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
	return m[1]
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\s+/g, ' ')
		.trim();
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
				die(3, { leveraged_asset_id: 50 }),
				die(3, { leveraged_asset_id: 51 }),
				die(1, { is_interference: true, leveraged_asset_id: 60 }),
				die(1, { is_interference: true, leveraged_asset_id: 61 }),
				die(1, { is_interference: true, leveraged_asset_id: 62 }),
			],
		);
		expect(text).toBe('2 aid · 1 interfere');
	});

	it('counts the actor as aid and an undecided player on neither side', () => {
		const text = footer([participant(1, null), participant(ACTOR, null), participant(3, null, true)], baseDice());
		expect(text).toBe('1 aid · 0 interfere');
	});
});

// The Ready footer's last sentence: the one player still to ready is told that
// pressing Ready rolls the dice. Everyone else, and every watcher, reads nothing new.
describe('DiceRollPanel: "Readying now rolls the dice."', () => {
	const SENTENCE = 'Readying now rolls the dice.';

	it('says it to the last player still to ready', () => {
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
			}),
		);
		expect(html).toContain(SENTENCE);
	});

	it('says nothing to a player who is not the last to ready', () => {
		// Pia has not readied either, so otto is not the last.
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, null, false)],
			}),
		);
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing to a watcher, even when everyone else has readied', () => {
		const html = plain(
			panel({
				currentPlayerID: 4,
				participants: [participant(ACTOR, 'aid', true), participant(1, null, true), participant(3, 'aid', true)],
			}),
		);
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing once the viewer has readied: the way back is the green Ready ✓', () => {
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, 'aid', true), participant(3, 'aid', true)],
			}),
		);
		expect(html).not.toContain(SENTENCE);
	});

	it('says nothing while the viewer owes a Make Demands decision, as there is no Ready to press', () => {
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
				heldDecisions: ['how many of {p2}’s assets go onto the roll'],
			}),
		);
		expect(html).not.toContain(SENTENCE);
	});

	it('keeps the Opposing leverages line under the Ready button', () => {
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, null, false), participant(3, 'aid', true)],
			}),
		);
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
	over: {
		stage?: Stage;
		currentPlayerID?: number;
		dice?: DiceRollDie[];
		participants?: RollParticipant[];
		outcome?: 'make' | 'mar' | null;
		heading?: StepHeading | null;
		heldDecisions?: string[];
		heldForms?: string[];
		assets?: unknown[];
		bankedDice?: unknown[];
		copy?: boolean;
		unread?: boolean;
	} = {},
): string {
	const { body } = render(DiceRollPanel, {
		props: {
			roll: {
				id: 9,
				game_id: 1,
				plan_id: 1,
				row_number: 5,
				is_shake_up: false,
				actor_id: ACTOR,
				difficulty: 3,
				adjusted_difficulty: null,
				result: over.stage === 'resolved' ? 2 : null,
				outcome: over.outcome ?? null,
				stage: over.stage ?? 'leverage',
				unread: over.unread,
			} as never,
			dice: over.dice ?? baseDice(),
			votes: [],
			participants: over.participants ?? [participant(ACTOR, null), participant(1, null), participant(3, null)],
			bankedDice: (over.bankedDice ?? []) as never,
			assets: (over.assets ?? []) as never,
			currentPlayerID: over.currentPlayerID ?? 1,
			players,
			heading: over.heading ?? null,
			heldDecisions: over.heldDecisions ?? [],
			heldForms: over.heldForms ?? [],
			copy: over.copy ?? false,
		},
	});
	return body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
}

/** The words, with each player's name span unwrapped: the name is drawn in its colour (a span of
 *  its own), and these tests read the sentence around it. */
const plain = (html: string) =>
	html.replace(
		/<span class="player-name[^"]*"[^>]*>(?:<svg[\s\S]*?<\/svg>)?(?:<span class="player-name-text">)?([^<]*)(?:<\/span>)?<\/span>/g,
		'$1',
	);
const coloured = (name: string) =>
	new RegExp(`<span class="player-name"[^>]*--player-name-color: #[0-9A-Fa-f]{6}[^>]*>${name}</span>`);

describe('DiceRollPanel as a step', () => {
	it('open, it is a region named for the roll with the heading first', () => {
		const html = panel({ heading: aHeading('the roll', { yours: false }) });
		expect(html).toContain('aria-label="Dice roll"');
		expect(html.indexOf('The roll</span>')).toBeLessThan(
			plain(html).indexOf('wren rolls two dice against difficulty 3'),
		);
	});

	it('says what is being rolled in a sentence', () => {
		expect(plain(panel())).toContain('wren rolls two dice against difficulty 3.');
	});

	it("draws the actor's name in their colour, in the sentence and in the roster", () => {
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
					id: 9,
					game_id: 1,
					plan_id: null,
					row_number: 14,
					is_shake_up: true,
					shake_up_category: 'esteem',
					actor_id: ACTOR,
					difficulty: 0,
					adjusted_difficulty: null,
					result: null,
					outcome: null,
					stage: 'leverage',
				} as never,
				dice: baseDice(),
				votes: [],
				participants: [participant(ACTOR, null)],
				bankedDice: [],
				assets: [],
				currentPlayerID: 1,
				players,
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

	it('names the main button for what it commits: Pass, or Ready for the roller while others owe', () => {
		// Not the actor, nothing drafted: the way through is to pass.
		expect(panel({ currentPlayerID: 1 })).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
		// The actor's tap only readies while otto and pia still owe: it says so, not "Roll".
		expect(panel({ currentPlayerID: ACTOR })).toMatch(/action-btn primary"[^>]*>\s*Ready\s*</);
	});

	// Round 16: a copy is 1:1. The step "call a difficulty vote?" is the roller's, so everyone else
	// sees the roller's two buttons, greyed out, in place of the old blank under the heading.
	it("draws the roller's vote buttons to everyone, live for the roller and greyed out for the rest", () => {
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
	it("says each player's side and dice, and not whether they are ready", () => {
		const html = plain(
			panel({
				participants: [
					participant(ACTOR, null, true),
					participant(1, 'interfere', false),
					participant(3, 'aid', true),
					participant(4, null, true),
					participant(5, null, false),
				],
				// Everyone has an asset still to leverage, so a readied one has simply readied.
				assets: [1, 2, 3, 4, 5].map((o) => mine(100 + o, o)),
			}),
		);
		const roster = html.slice(html.indexOf('plain-list roster'), html.indexOf('footer-summary'));
		expect(roster).toContain('wren · actor');
		expect(roster).toContain('· interfere');
		expect(roster).toContain('· aid');
		expect(roster).toContain('· passed');
		expect(roster).toContain('· choosing…');
		expect(roster).not.toMatch(/ready/);
	});
});

describe('DiceRollPanel: the notice naming the assets a draft will leverage', () => {
	it('draws each asset italic, joined as a list', () => {
		const mine = (id: number, name: string) => ({
			id,
			name,
			owner_id: 1,
			asset_type: 'resource',
			is_leveraged: false,
			is_destroyed: false,
			is_main_character: false,
		});
		rollDraft.begin(9);
		rollDraft.assetIds = new Set([70, 71]);
		try {
			const html = panel({ currentPlayerID: 1, assets: [mine(70, 'Lady Merrow'), mine(71, 'The Old Mill')] });
			expect(html).toMatch(
				/<em class="asset-name">Lady Merrow<\/em> and <em class="asset-name">The Old Mill<\/em> will be leveraged/,
			);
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
		const html = panel({ currentPlayerID: 1, heldDecisions: held, heldForms: ['Leverage on the roll'] });
		expect(plain(html)).toContain(
			'The roll waits for your Make Demands choice: how many of wren’s assets go onto the roll. Make it under “Leverage on the roll”; Ready comes after.',
		);
		expect(html).toMatch(coloured('wren'));
		expect(html).not.toMatch(/action-btn primary/);
		expect(html).not.toMatch(/>\s*Pass\s*</);
		// And no line sending them to pass, which they cannot do yet.
		expect(html).not.toContain('or pass');
	});

	it('joins two decisions held by one winner', () => {
		const html = panel({ currentPlayerID: 1, heldDecisions: [...held, 'keep or change who the plan is aimed at'] });
		expect(plain(html)).toContain(
			'how many of wren’s assets go onto the roll and keep or change who the plan is aimed at',
		);
	});

	// A watcher's copy of the winner's screen: whose choice, and who gets unreadied, are facts about
	// them, so it names them (design principle 10).
	it('names the winner in a watcher’s copy, where their own screen says "your" and "you"', () => {
		const draw = (copy: boolean) =>
			plain(panel({ currentPlayerID: 1, heldDecisions: held, heldForms: ['Leverage on the roll'], copy }));
		expect(draw(false)).toContain('The roll waits for your Make Demands choice:');
		expect(draw(false)).toContain('Opposing leverages will unready you.');
		expect(draw(true)).toContain("The roll waits for otto's Make Demands choice:");
		expect(draw(true)).toContain('Opposing leverages will unready otto.');
	});

	it('leaves everyone else their Pass button', () => {
		const html = panel({ currentPlayerID: 3 });
		expect(html).not.toContain('Make Demands choice');
		expect(html).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
	});
});

// ── Done, but you can still change it (owner, 2026-12-04) ─────────────────────
// The footer for each role. Every test names the viewer it renders, since a test titled for one
// viewer once drew another (retro 2026-11-23).
describe('DiceRollPanel: the green Ready ✓ for a player readied with dice left', () => {
	// otto (1) readied and still holds an asset; wren (the actor) and pia have not readied.
	const ottoReady = () =>
		panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, null), participant(1, 'aid', true), participant(3, null)],
			assets: [mine(70, 1)],
		});

	it("is the green done button, in the roll's full-width row, saying what a tap does", () => {
		const html = ottoReady();
		expect(html).toMatch(
			/<div class="step-actions"><button class="action-btn primary done-btn active"[^>]*>\s*Ready ✓ \(tap to add dice\)\s*<\/button>/,
		);
		// Commitments are one-way, so never "undo", and the old grey state word is gone.
		expect(html).not.toContain('tap to undo');
		expect(html).not.toContain('Unready<');
	});

	it('can be pressed (it reopens the dice)', () => {
		expect(ottoReady()).not.toMatch(/done-btn active"[^>]*disabled/);
	});

	it("is the actor's too: the roller readied with dice left gets the same button", () => {
		const html = panel({
			currentPlayerID: ACTOR,
			participants: [participant(ACTOR, null, true), participant(1, null), participant(3, null)],
			assets: [mine(71, ACTOR)],
		});
		expect(html).toMatch(/done-btn active"[^>]*>\s*Ready ✓ \(tap to add dice\)/);
	});

	it('goes when an opposing commit flips them back: the main button is theirs again', () => {
		const html = panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, null), participant(1, 'aid', false), participant(3, 'interfere')],
			assets: [mine(70, 1)],
		});
		expect(html).not.toContain('done-btn');
		expect(html).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
	});
});

describe("DiceRollPanel: the roller's button says what it will do", () => {
	const label = (html: string) => html.match(/action-btn primary"[^>]*>\s*([^<]*?)\s*</)?.[1];
	const draft = () => {
		rollDraft.begin(9);
		rollDraft.assetIds = new Set([71]);
	};

	it('says Ready while others still owe, and Roll only when theirs is the last Ready', () => {
		expect(label(panel({ currentPlayerID: ACTOR, assets: [mine(71, ACTOR)] }))).toBe('Ready');
		const last = panel({
			currentPlayerID: ACTOR,
			participants: [participant(ACTOR, null), participant(1, null, true), participant(3, 'aid', true)],
		});
		expect(label(last)).toBe('Roll');
	});

	it('says Commit and ready / Commit and roll with a die drafted', () => {
		draft();
		try {
			expect(label(panel({ currentPlayerID: ACTOR, assets: [mine(71, ACTOR)] }))).toBe('Commit and ready');
			const last = panel({
				currentPlayerID: ACTOR,
				assets: [mine(71, ACTOR)],
				participants: [participant(ACTOR, null), participant(1, null, true), participant(3, 'aid', true)],
			});
			expect(label(last)).toBe('Commit and roll');
		} finally {
			rollDraft.clearPicks();
		}
	});

	// The roller's commit is an aid die, which flips a readied interferer who could still commit back to
	// unready (the server's runAutoUnreadySweep), so it would not roll: "Commit and ready", with no line.
	it('says Commit and ready, not roll, when its commit would unready an interferer who can still commit', () => {
		draft();
		try {
			const readied = [participant(ACTOR, null), participant(1, 'interfere', true), participant(3, 'aid', true)];
			const html = panel({
				currentPlayerID: ACTOR,
				participants: readied,
				assets: [mine(71, ACTOR), mine(72, 1)], // otto holds an asset he could still add
			});
			expect(label(html)).toBe('Commit and ready');
			expect(plain(html)).not.toContain('Readying now');
		} finally {
			rollDraft.clearPicks();
		}
	});

	it('still says Commit and roll when no readied interferer could commit, or the readied ones are aiders', () => {
		draft();
		try {
			const readied = [participant(ACTOR, null), participant(1, 'interfere', true), participant(3, 'aid', true)];
			// otto is readied but has spent everything: nothing to flip.
			expect(
				label(
					panel({
						currentPlayerID: ACTOR,
						participants: readied,
						assets: [mine(71, ACTOR), mine(72, 1, { is_leveraged: true }), mine(73, 3)],
					}),
				),
			).toBe('Commit and roll');
			// an aider with dice is not opposed to an aid commit
			expect(
				label(
					panel({
						currentPlayerID: ACTOR,
						participants: [participant(ACTOR, null), participant(3, 'aid', true)],
						assets: [mine(71, ACTOR), mine(73, 3)],
					}),
				),
			).toBe('Commit and roll');
		} finally {
			rollDraft.clearPicks();
		}
	});

	it('leaves a bare Roll as it is: nothing committed unreadies no one', () => {
		const html = panel({
			currentPlayerID: ACTOR,
			participants: [participant(ACTOR, null), participant(1, 'interfere', true), participant(3, 'aid', true)],
			assets: [mine(71, ACTOR), mine(72, 1)],
		});
		expect(label(html)).toBe('Roll');
	});

	it('flips live when another player readies or reopens: same viewer, new participants', () => {
		const owing = [participant(ACTOR, null), participant(1, 'aid', true), participant(3, null)];
		const done = [participant(ACTOR, null), participant(1, 'aid', true), participant(3, null, true)];
		const reopened = [participant(ACTOR, null), participant(1, 'aid', false), participant(3, null, true)];
		const as = (participants: RollParticipant[]) => label(panel({ currentPlayerID: ACTOR, participants }));
		expect([as(owing), as(done), as(reopened)]).toEqual(['Ready', 'Roll', 'Ready']);
	});

	it('gives the roller no "Readying now" line, since the label says it', () => {
		const html = panel({
			currentPlayerID: ACTOR,
			participants: [participant(ACTOR, null), participant(1, null, true), participant(3, 'aid', true)],
		});
		expect(html).not.toContain('Readying now rolls the dice.');
	});

	it('puts the line for a last aider right under the button, not under the tally', () => {
		const html = plain(
			panel({
				currentPlayerID: 1,
				participants: [participant(ACTOR, 'aid', true), participant(1, null), participant(3, 'aid', true)],
			}),
		);
		const at = html.indexOf('Readying now rolls the dice.');
		expect(at).toBeGreaterThan(html.indexOf('action-btn primary'));
		expect(at).toBeLessThan(html.indexOf('Opposing leverages'));
		expect(html.slice(html.indexOf('footer-summary'))).not.toContain('Readying now');
	});
});

describe('DiceRollPanel: "no dice left" in the list of players', () => {
	const rosterOf = (html: string) =>
		plain(html).slice(plain(html).indexOf('plain-list roster'), plain(html).indexOf('footer-summary'));
	// Everyone but pia has nothing left to leverage: their only assets are spent.
	const spent = (o: number) => mine(200 + o, o, { is_leveraged: true });
	const base = {
		participants: [
			participant(ACTOR, null),
			participant(1, 'interfere', true),
			participant(3, 'aid', true),
			participant(4, null, true),
		],
		assets: [spent(ACTOR), spent(1), mine(90, 3), spent(4)],
	};

	it('reads "interfere · no dice left" for a readied player with nothing to add, and "no dice left" with no side', () => {
		const roster = rosterOf(panel({ ...base, currentPlayerID: 3 }));
		expect(roster).toContain('otto · interfere · no dice left');
		expect(roster).toContain('quin · no dice left');
		expect(roster).not.toContain('no dice<');
	});

	it("says the same line on every screen, the actor's own included", () => {
		const lines = [3, ACTOR, 1].map((v) => rosterOf(panel({ ...base, currentPlayerID: v })).match(/otto[^<]*/)?.[0]);
		expect(new Set(lines).size).toBe(1);
		expect(lines[0]).toBe('otto · interfere · no dice left');
	});

	it('does not say it of a player who readied with dice left, or who has not readied', () => {
		const roster = rosterOf(panel({ ...base, currentPlayerID: 3 }));
		expect(roster).toContain('pia · aid<'); // pia holds an asset: just her side
		const owing = rosterOf(
			panel({
				currentPlayerID: 3,
				participants: [participant(ACTOR, null), participant(1, 'interfere', false)],
				assets: [spent(1)],
			}),
		);
		expect(owing).toContain('otto · interfere<'); // empty-handed but not readied yet
	});

	it('does not call a passer "no dice left" when they still hold an asset', () => {
		const roster = rosterOf(
			panel({
				currentPlayerID: 3,
				participants: [participant(ACTOR, null), participant(4, null, true)],
				assets: [mine(91, 4)],
			}),
		);
		expect(roster).toContain('quin · passed');
		expect(roster).not.toContain('no dice left');
	});

	it('has no exemption for the actor', () => {
		const roster = rosterOf(
			panel({
				currentPlayerID: 3,
				participants: [participant(ACTOR, null, true), participant(3, null)],
				assets: [spent(ACTOR), mine(90, 3)],
			}),
		);
		expect(roster).toContain('wren · actor · no dice left');
	});
});

describe("DiceRollPanel as a copy of another player's screen (a plan roll, for a player with no dice left)", () => {
	// otto (1) is the waitee, drawn AS otto. The viewer, quin, holds a draft and a banked die of their own:
	// neither may appear on otto's screen.
	const viewerBanked = [{ id: 5, game_id: 1, player_id: 4, source: 'x', used_at: null, used_roll_id: null }];
	const copyOfOtto = (over: Parameters<typeof panel>[0] = {}) =>
		panel({
			currentPlayerID: 1,
			copy: true,
			participants: [
				participant(ACTOR, null),
				participant(1, null),
				participant(3, 'interfere', true),
				participant(4, null, true),
			],
			assets: [mine(70, 1), mine(80, 4)],
			bankedDice: viewerBanked,
			...over,
		});

	it("shows no pick of the viewer's: not their drafted side, assets or banked die", () => {
		rollDraft.begin(9);
		rollDraft.intent = 'interfere';
		rollDraft.assetIds = new Set([70, 80]);
		rollDraft.bankedIds = new Set([5]);
		try {
			const html = plain(copyOfOtto());
			// otto has picked no side on the server, so neither chip is selected, and nothing is drafted.
			expect(html).not.toMatch(/chip[^"]*selected/);
			expect(html).not.toContain('will be leveraged');
			expect(html).not.toContain('will be spent');
			expect(html).not.toContain('Commit interference');
			expect(html).not.toContain('Spend a banked die');
		} finally {
			rollDraft.clearPicks();
		}
	});

	it("draws the waitee's main button, greyed by the caller, and never the green", () => {
		const html = copyOfOtto();
		expect(html).toMatch(/action-btn primary"[^>]*>\s*Pass\s*</);
		expect(html).not.toContain('done-btn');
	});

	it('shows what the waitee has committed or broadcast: their side, from the server', () => {
		const html = copyOfOtto({
			participants: [participant(ACTOR, null), participant(1, 'aid'), participant(4, null, true)],
		});
		expect(html).toMatch(/selected/); // otto\'s own side, which the server broadcast
	});

	it('sends nothing from a copy, whichever control is pressed', () => {
		const src = readFileSync(join(__dirname, 'DiceRollPanel.svelte'), 'utf8');
		// the belt over copyGuard: every action goes through run(), and the draft toggles check `copy` themselves
		expect(src).toMatch(/if \(busy \|\| copy\) return;/);
		expect(src).toMatch(/if \(intentLocked \|\| busy \|\| copy\) return;/);
		expect((src.match(/if \(myReady \|\| busy \|\| copy\) return;/g) ?? []).length).toBe(2);
	});
});

describe('DiceRollPanel: the Shake-Up roll', () => {
	const shake = (category: 'esteem' | 'knowledge' | 'power', over: { ready?: boolean } = {}) =>
		render(DiceRollPanel, {
			props: {
				roll: {
					id: 9,
					game_id: 1,
					plan_id: null,
					row_number: 14,
					is_shake_up: true,
					shake_up_category: category,
					actor_id: ACTOR,
					difficulty: 0,
					adjusted_difficulty: null,
					result: null,
					outcome: null,
					stage: 'leverage',
				} as never,
				dice: baseDice(),
				votes: [],
				participants: [participant(ACTOR, null, over.ready ?? false)],
				bankedDice: [],
				assets: [mine(60, ACTOR)] as never,
				currentPlayerID: ACTOR,
				players,
			},
		})
			.body.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/\s+/g, ' ');

	it('says that leverage lasts the whole Shake-Up, under the retinue heading: Esteem, then Knowledge, never Power', () => {
		const line = (c: 'esteem' | 'knowledge' | 'power') =>
			shake(c).match(/Leverage from your retinue<\/span>(?: <span class="section-note[^"]*">([^<]*)<\/span>)?/)?.[1];
		expect(line('esteem')).toBe('A leveraged asset stays leveraged for Knowledge and Power.');
		expect(line('knowledge')).toBe('A leveraged asset stays leveraged for Power.');
		expect(line('power')).toBeUndefined();
	});

	it('says nothing of it on a plan roll', () => {
		expect(panel({ currentPlayerID: ACTOR, assets: [mine(71, ACTOR)] })).not.toContain('stays leveraged');
	});

	it('has no "Rolled" button: a readied roller is only the busy dots until the finished line', () => {
		const html = shake('esteem', { ready: true });
		expect(html).not.toContain('Rolled');
		expect(html).not.toMatch(/>\s*Ready ✓/);
		expect(html).toMatch(/action-btn primary" disabled[^>]*>…</);
	});
});

describe('DiceRollPanel: readied with nothing left and no copy yet', () => {
	// The roll's ready update can reach a tab a moment before the row state that names the waitee to copy.
	// That moment draws the busy dots, never the disabled "Ready (nothing left to add)" the board replaced.
	it('draws a disabled "…", and no sentence or state word', () => {
		const html = panel({
			currentPlayerID: 1,
			participants: [participant(ACTOR, null), participant(1, 'aid', true), participant(3, null)],
			assets: [mine(70, 1, { is_leveraged: true })],
		});
		expect(html).toMatch(/action-btn primary" disabled[^>]*>…</);
		expect(html).not.toMatch(/nothing left to add|no dice left\)|ready automatically|Ready ✓/);
	});
});

describe('DiceRollPanel: a roll not read yet', () => {
	for (const stage of ['decide_vote', 'voting', 'leverage'] as const) {
		it(`at ${stage} it says it is loading, and draws no dice, votes, players or controls`, () => {
			const html = panel({
				stage,
				unread: true,
				dice: [],
				participants: [],
				heading: aHeading('the roll', { yours: true }),
				currentPlayerID: ACTOR,
			});
			expect(html).toContain('The roll</span>');
			expect(html).toContain('Loading…');
			expect(html).not.toContain('rolls no dice');
			expect(html).not.toContain('have voted');
			expect(html).not.toContain('<button');
			expect(html).not.toContain('dice-groups');
		});
	}
});
