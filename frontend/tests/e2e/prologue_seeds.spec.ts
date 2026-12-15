import { test, expect } from './fixtures';
import { cleanupGameAfterEach, expectHeading, tableTitle, visitTable, reloadTable } from './helpers';
import {
	claimTile,
	claimTurns,
	seatPlayers,
	seedPrologueChoosing,
	seedPrologueLastClaim,
} from './helpers/prologue_claim';
import { shot } from './helpers/fadeAudit';

// The dev seeds for the middle of the Prologue (POST /api/dev/seed, "prologue_choosing" and
// "prologue_last_claim"), and the helpers that wrap them, looked at as a player sees the table at 375px.
// What the seed claims is the server's business (handler/dev_prologue_integration_test.go); this checks
// that the seeded game opens in the browser where it says it is, and that a spec can carry on from it.
//
// Set SHOTS_DIR to also write the screenshots the PR shows.

const PHONE = { width: 375, height: 812 };
const track = cleanupGameAfterEach();

test('prologue_choosing: round 2, one claim in, and the claims carry on from there', async ({ browser }) => {
	const { gameID, players } = await seedPrologueChoosing(['alice', 'bob', 'carol'], { round: 2, claims: 1 });
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { alice, bob, carol } = seats;
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));

	// Round 1 is done and alice has claimed in round 2: bob and carol still owe their claim, at once.
	await expect(tableTitle(bob.page)).toHaveText('Prologue · Round 2');
	await expectHeading(bob.page, 'Your move · also carol. Choose a tile');
	await expectHeading(carol.page, 'Your move · also bob. Choose a tile');
	await expectHeading(alice.page, 'Waiting on bob and carol. Choose a tile');
	await shot(alice.page, 'seed-choosing-round2-alice');
	await shot(bob.page, 'seed-choosing-round2-bob');

	// A spec can go on claiming over the API from the seeded state: bob, the first still owed, claims a
	// tile the seed's pick list leaves alone. Seeded seats start with `claimed` at zero, so the picks
	// given are the ones to take from here on.
	await claimTurns(gameID, seats, 1, {
		alice: [['hailing_from', 'Underground']],
		bob: [['hailing_from', 'Upon the Cliffs']],
		carol: [['hailing_from', 'The River Delta']],
	});
	const { claims } = await (await bob.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	expect(claims).toHaveLength(5); // round 1's three, alice's in round 2, and bob's

	for (const s of Object.values(seats)) await s.ctx.close();
});

test('prologue_choosing: the default is round 1 with one claim in', async ({ browser }) => {
	const { gameID, players } = await seedPrologueChoosing(['alice', 'bob']);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));
	await expect(tableTitle(seats.bob.page)).toHaveText('Prologue · Round 1');
	await expectHeading(seats.bob.page, 'Your move. Choose a tile');
	await expectHeading(seats.alice.page, 'Waiting on bob. Choose a tile');
	for (const s of Object.values(seats)) await s.ctx.close();
});

test('prologue_last_claim: round 3 with one claim left, and that claim ranks the tracks and opens the closing', async ({
	browser,
}) => {
	const { gameID, players } = await seedPrologueLastClaim(['alice', 'bob', 'carol']);
	track(gameID);
	const seats = await seatPlayers(browser, players, PHONE);
	const { alice, bob } = seats;
	const before = await (await alice.ctx.request.get(`/api/tables/${gameID}`)).json();
	expect(before.game.prologue_ranking_step).toBeNull();
	await Promise.all(Object.values(seats).map((s) => visitTable(s.page, gameID)));
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Round 3');
	await shot(alice.page, 'seed-last-claim-alice');
	await shot(bob.page, 'seed-last-claim-bob');
	// The last claim over the API, by whoever is still owed: it ranks all three tracks in the same
	// request, so the game is at the closing straight away, with no declare or spend step between.
	const sheets = await (await alice.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const last = Object.values(seats).find((s) => s.id === sheets.current_player_id)!;
	await claimTile(last.ctx.request, gameID, last.id, 'hailing_from', 'The River Delta', 'last');
	const after = await (await alice.ctx.request.get(`/api/tables/${gameID}`)).json();
	expect(after.game.prologue_ranking_step).toBe('closing');
	await reloadTable(alice.page);
	await expect(tableTitle(alice.page)).toHaveText('Prologue · Closing');
	await shot(alice.page, 'seed-last-claim-closing-alice');
	for (const s of Object.values(seats)) await s.ctx.close();
});
