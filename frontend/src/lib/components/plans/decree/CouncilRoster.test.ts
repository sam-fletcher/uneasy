import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import CouncilRoster from './CouncilRoster.svelte';
import { decreeScene } from './shared';
import type { PlanContext } from '../types';

// The council list names the asset each JOINER leveraged ("lyn · leveraged The Salt Ledger"), so a
// joiner's line reads as the part they bought. Auto-seated members (the preparer, players above them,
// the monarch's owner) leveraged nothing and read as before; so does a joiner from a game parked
// before the server recorded the asset (no entry: the name only, no error).

const RAVI = 1; // preparer and signatory
const SOL = 2; // auto-seated above the preparer
const LYN = 3; // joined by leveraging
const OLD = 4; // joined before the asset was recorded

const players = [RAVI, SOL, LYN, OLD].map((id, i) => ({ id, display_name: ['ravi', 'sol', 'lyn', 'old'][i] }));
const asset = (id: number, name: string) => ({ id, name });

function lines(opts: {
	leverage?: { player_id: number; asset_id: number }[];
	assets?: { id: number; name: string }[];
}): string[] {
	const plan = {
		id: 9,
		plan_type: 'propose_decree',
		status: 'resolving',
		preparer_id: RAVI,
		resolution_data: JSON.stringify({
			propose_decree: {
				signatory_id: RAVI,
				signatory_player_ids: [RAVI, SOL, LYN, OLD],
				debate_started: true,
				...(opts.leverage ? { council_leverage: opts.leverage } : {}),
			},
		}),
	};
	const ctx = {
		plans: [plan],
		players,
		rankings: [],
		assets: opts.assets ?? [],
		currentPlayerID: RAVI,
		rollActive: false,
		rollOutcome: null,
	} as unknown as PlanContext;
	const scene = decreeScene(ctx, plan as never);
	const html = render(CouncilRoster, { props: { ctx, scene } }).body;
	return [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) =>
		m[1]
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<em class="asset-name">([^<]*)<\/em>/g, '*$1*')
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ')
			.trim(),
	);
}

describe('The council list names what a joiner leveraged', () => {
	const salt = asset(30, 'The Salt Ledger');

	it("shows a joiner's asset, in the shared italic name, and nothing on anyone else's line", () => {
		expect(lines({ leverage: [{ player_id: LYN, asset_id: 30 }], assets: [salt] })).toEqual([
			'ravi · signatory',
			'sol',
			'lyn · leveraged *The Salt Ledger*',
			'old',
		]);
	});

	it("shows the asset's current name, so a rename since the join shows", () => {
		expect(lines({ leverage: [{ player_id: LYN, asset_id: 30 }], assets: [asset(30, 'The Pepper Ledger')] })[2]).toBe(
			'lyn · leveraged *The Pepper Ledger*',
		);
	});

	it('draws a legacy joiner (no recorded asset) as the name only, with no error', () => {
		expect(lines({})).toEqual(['ravi · signatory', 'sol', 'lyn', 'old']);
		// An older server's data has no council_leverage key at all; an entry for another player changes nothing.
		expect(lines({ leverage: [{ player_id: LYN, asset_id: 30 }], assets: [salt] })[3]).toBe('old');
	});

	it("draws the name only when the recorded asset is gone from the table's assets (destroyed since)", () => {
		expect(lines({ leverage: [{ player_id: LYN, asset_id: 30 }], assets: [] })[2]).toBe('lyn');
	});
});
