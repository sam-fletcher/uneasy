import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { screenOf } from './standInFixture';
import { pieceIn } from './pieceTestKit';
import ProposeDuelPanel from './ProposeDuelPanel.svelte';
import type { PlanContext } from './types';

// The duel's difficulty was a bare number tacked on the end of the "ravi vs sol" line.
// It is the shared meter now (the challenged player's esteem status: on a mar, that many
// of the loser's stakes change hands), and a "What can happen" says what a make and a
// mar do. Both are for everyone until the dice land.

// The panel listens for the duel's window events and lets go of them when it is destroyed,
// which a server render does too: give it a window to subscribe to.
beforeAll(() => {
	vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
});
afterAll(() => {
	vi.unstubAllGlobals();
});

const CHALLENGER = 1;
const CHALLENGED = 2;
const BYSTANDER = 3;
const textOf = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<span class="player-name"[^>]*>([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const PEERS = [
	{
		id: 11,
		owner_id: CHALLENGER,
		asset_type: 'peer',
		name: 'Ser Ott',
		is_main_character: true,
		is_destroyed: false,
		marginalia: [],
	},
	{
		id: 12,
		owner_id: CHALLENGED,
		asset_type: 'peer',
		name: 'Dame Orr',
		is_main_character: true,
		is_destroyed: false,
		marginalia: [],
	},
];

function renderDuel(opts: {
	seat: number;
	phase: 'setup' | 'bouts' | 'roll' | 'done';
	peers?: boolean;
	outcome?: 'make' | 'mar' | null;
	/** The preparer's (the duellist's) esteem rank; null leaves it unloaded. Default 2. */
	myRank?: number | null;
	/** The real viewer, when the screen is a watcher's copy of `seat`'s. */
	viewer?: number;
}): string {
	const myRank = opts.myRank === undefined ? 2 : opts.myRank;
	const plan = {
		id: 9,
		plan_type: 'propose_duel',
		status: 'resolving',
		preparer_id: CHALLENGER,
		target_player_id: CHALLENGED,
		preparation_notes: 'at dawn',
		resolution_data: JSON.stringify({ duel: { phase: opts.phase, duel_type: 'arms' } }),
	};
	const ctx = {
		gameID: 1,
		currentRow: 5,
		endingMode: null,
		plans: [plan] as never,
		assets: (opts.peers ? PEERS : []) as never,
		players: [
			{ id: CHALLENGER, display_name: 'ravi' },
			{ id: CHALLENGED, display_name: 'sol' },
			{ id: BYSTANDER, display_name: 'mei' },
		] as never,
		rankings: [
			{ id: 1, game_id: 1, category: 'esteem', player_id: CHALLENGED, rank: 2 },
			...(myRank == null ? [] : [{ id: 2, game_id: 1, category: 'esteem', player_id: CHALLENGER, rank: myRank }]),
		] as never,
		currentPlayerID: opts.seat,
		viewerID: opts.viewer,
		copy: opts.viewer !== undefined,
		focusPlayerID: null,
		isFocusPlayer: false,
		rollActive: false,
		rollOutcome: opts.outcome ?? null,
		activeRoll: null,
		onRollCreated: () => {},
		onPlansChanged: () => {},
		onPlanPrepared: () => {},
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	} as PlanContext;
	return render(ProposeDuelPanel, {
		context: screenOf(ctx.currentPlayerID, ctx.copy),
		props: { ctx, plan: plan as never, mode: 'resolve' },
	}).body;
}

describe('Propose Duel: the difficulty', () => {
	it.each(['setup', 'bouts'] as const)(
		"is the challenged player's esteem, filled from the hard end, for everyone, in the %s step",
		(phase) => {
			for (const seat of [CHALLENGER, CHALLENGED, BYSTANDER]) {
				expect(pieceIn(renderDuel({ seat, phase }))).toMatchObject({
					value: 4,
					base: 4,
					from: 'hard',
					track: 'esteem',
					rank: 2,
					stop: 4,
					rankPlayer: CHALLENGED,
					pushes: [],
				});
			}
		},
	);

	it('is no longer a bare figure on a "ravi vs sol" line: the pairing is a set piece, and the difficulty piece shows it', () => {
		const t = textOf(renderDuel({ seat: BYSTANDER, phase: 'setup' }));
		expect(t).not.toContain('ravi vs sol');
		expect(t).toMatch(/ravi\s+faces\s+sol/);
		expect(t).not.toMatch(/sol\s*·\s*difficulty/);
		expect(pieceIn(renderDuel({ seat: BYSTANDER, phase: 'setup' }))?.value).toBe(4);
	});

	it('is gone once the dice have landed', () => {
		for (const o of ['make', 'mar'] as const)
			expect(pieceIn(renderDuel({ seat: BYSTANDER, phase: 'roll', outcome: o }))).toBeNull();
	});
});

describe('Propose Duel: the pairing after setup', () => {
	// Owner ruling 2026-11-25: the set piece is for the setup step; later steps carry what
	// setup settled as plain text in its finished line.
	it('is the set piece in setup, with no finished line yet', () => {
		const html = renderDuel({ seat: BYSTANDER, phase: 'setup', peers: true });
		expect(html).toContain('<section class="set-piece ');
		expect(textOf(html)).not.toContain('Stakes set');
	});

	it.each(['bouts', 'roll', 'done'] as const)('is a plain finished line in the %s step, with no set piece', (phase) => {
		for (const seat of [CHALLENGER, CHALLENGED, BYSTANDER]) {
			const html = renderDuel({ seat, phase, peers: true });
			expect(html).not.toContain('set-piece');
			// (textOf puts a space where a tag was, so the possessive's gap is the helper's)
			expect(textOf(html).replace(/ 's/g, "'s")).toContain("Stakes set: ravi's Ser Ott faces sol's Dame Orr");
			expect(html.match(/Stakes set/g)).toHaveLength(1);
		}
	});

	it('stands a player with no peer on their own name', () => {
		expect(textOf(renderDuel({ seat: BYSTANDER, phase: 'bouts' }))).toContain('Stakes set: ravi faces sol');
	});

	it('marks the finished line with the peer icon, not the retired crest', () => {
		// Both duellers are peers, so the stakes line wears the peer icon (AssetTypeIcon).
		const html = renderDuel({ seat: BYSTANDER, phase: 'bouts', peers: true });
		expect(html).toMatch(/<span class="type-icon[^"]*"[^>]*aria-label="Peer"/);
		expect(html).not.toContain('M12 3l8 3v6.5c0 5-4.6 7.8-8 9.2');
	});
});

describe('Propose Duel: "What can happen"', () => {
	const toggle = /<button[^>]*aria-expanded="false"[^>]*>[\s\S]*?What can happen/;

	it.each(['setup', 'bouts'] as const)('is a collapsed row for everyone in the %s step', (phase) => {
		for (const seat of [CHALLENGER, CHALLENGED, BYSTANDER]) expect(renderDuel({ seat, phase })).toMatch(toggle);
	});

	it('is gone once the dice have landed: the claim step says what each side may take', () => {
		for (const o of ['make', 'mar'] as const)
			expect(renderDuel({ seat: BYSTANDER, phase: 'roll', outcome: o })).not.toContain('What can happen');
	});
});

describe('Propose Duel: the stake line', () => {
	// The duellist's own screen says what their rank allows, with the rank chip inline. The cap is
	// 1 + esteem status (6 − rank), the server's game.MaxStakes; the words are round 20's.
	const STAKE_LINE = /Your\s+EST\s+2\s+lets you stake up to 5 assets\./;

	it("says the cap with the rank chip inline, on the duellist's own screen", () => {
		const html = renderDuel({ seat: CHALLENGER, phase: 'setup', peers: true });
		expect(textOf(html)).toMatch(STAKE_LINE);
		expect(html).toContain('aria-label="ravi, esteem rank 2"');
		// The picker's own label drops the old parenthetical; no second cap line is drawn.
		expect(textOf(html)).not.toContain('esteem allows');
	});

	it("names the duellist on a watcher's copy of their screen: the chip is the duellist's, not the watcher's", () => {
		const html = renderDuel({ seat: CHALLENGER, phase: 'setup', peers: true, viewer: BYSTANDER });
		expect(textOf(html)).toMatch(/ravi\s*'s\s+EST\s+2\s+lets them stake up to 5 assets\./);
		expect(html).toContain('aria-label="ravi, esteem rank 2"');
	});

	it("is absent until the duellist's rank has loaded: no cap is drawn the server would refuse", () => {
		const html = renderDuel({ seat: CHALLENGER, phase: 'setup', peers: true, myRank: null });
		expect(textOf(html)).not.toMatch(/lets you stake/);
		expect(textOf(html)).not.toMatch(/Pick 1/);
		// (The difficulty piece draws the challenged player's chip; the duellist's own chip is what is absent.)
		expect(html).not.toContain('ravi, esteem rank');
	});
});
