import { test, expect } from './fixtures';
import { cleanupGameAfterEach, expectHeading, tableTitle, visitTable } from './helpers';
import { paint, playerContext, resolveToken, seedGame } from './helpers/endgame';

// The row 7 → 8 ending vote, read at phone width as the players see it.
//
// What this pins down is the redesign's ruling about a CHOICE: the two endings
// are chips, neither is coloured to mean anything, and the one you picked has
// the bright gold border and nothing else (no fill). The vote's behaviour (counts,
// changing your mind, the last vote closing it) is exercised through the real
// screen, and the vote is opened through the real gate: the focus player
// passing on row 7.

const track = cleanupGameAfterEach();

test('the ending vote is two chips, the pick is bright gold, and the last vote closes it', async ({ browser }) => {
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob', 'carol'], current_row: 7 });
	track(seeded.game_id);
	const id = seeded.game_id;

	const [aliceCtx, bobCtx, carolCtx] = await Promise.all(
		['alice', 'bob', 'carol'].map((n) => playerContext(browser, n)),
	);
	// Row 7 is complete once the focus player (alice) passes: that is what opens the vote.
	// The server lets the marker move only after the turn's scene, so alice plays one first.
	const scene = await aliceCtx.request.post(`/api/tables/${id}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.status(), `scene: ${await scene.text()}`).toBe(201);
	const end = await aliceCtx.request.post(`/api/tables/${id}/end-scene`, {
		data: { record_line: 'The scene closes.' },
	});
	expect(end.status(), `end-scene: ${await end.text()}`).toBe(200);
	const pass = await aliceCtx.request.post(`/api/tables/${id}/pass-focus`);
	expect(pass.ok(), 'pass-focus should open the vote').toBeTruthy();

	const alice = await aliceCtx.newPage();
	const bob = await bobCtx.newPage();
	await Promise.all([visitTable(alice, id), visitTable(bob, id)]);

	const panel = (page: typeof alice) => page.locator('.endgame-vote');
	await expect(panel(alice)).toBeVisible();
	await expect(panel(bob)).toBeVisible();
	await expect(tableTitle(alice)).toContainText('Ending Vote');
	// One heading, the step's: the panel draws none, and no line repeats who is still to vote.
	await expectHeading(alice, /^Your\s+move\s+·\s+also\s+\w+\s+and\s+others\.\s+How\s+will\s+the\s+game\s+end\?$/);
	await expect(panel(alice).locator('h2, h3')).toHaveCount(0);
	await expect(alice.getByText('Still waiting on')).toHaveCount(0);

	// The step has no outline and no fill (it used to be a violet-framed panel).
	const frame = await paint(panel(alice));
	expect(frame.borderWidth, 'no border around the step').toBe('0px');
	expect(frame.background, 'no fill behind the step').toBe('rgba(0, 0, 0, 0)');

	const smooth = (page: typeof alice) => page.getByRole('button', { name: 'Smooth Landing' });
	const explosive = (page: typeof alice) => page.getByRole('button', { name: 'Explosive Finale' });
	const mode = (page: typeof alice, label: string) => page.locator('.mode', { hasText: label });

	// Nobody has voted: neither chip is picked, and each one is a 44px target.
	await expect(smooth(alice)).toHaveAttribute('aria-pressed', 'false');
	await expect(explosive(alice)).toHaveAttribute('aria-pressed', 'false');
	for (const chip of [smooth(alice), explosive(alice)]) {
		expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
	await expect(alice.locator('.endgame-vote .standing')).toContainText('0 of 3 votes in');

	// Alice picks Explosive Finale. The chip gets the bright gold border, in the
	// same raised fill as its neighbour: the pick is the border, never a fill.
	const you = await resolveToken(alice, '--color-you');
	await explosive(alice).click();
	await expect(explosive(alice)).toHaveAttribute('aria-pressed', 'true');
	const picked = await paint(explosive(alice));
	const other = await paint(smooth(alice));
	expect(picked.borderColor, 'the pick wears bright gold').toBe(you);
	expect(picked.color, 'its words wear it too').toBe(you);
	expect(other.borderColor, 'the other chip is not gold').not.toBe(you);
	expect(picked.background, 'the pick adds no fill').toBe(other.background);

	// The count and the words that say whose vote it is, beside the chip.
	await expect(mode(alice, 'Explosive Finale')).toContainText('1 vote');
	await expect(mode(alice, 'Explosive Finale')).toContainText('Your vote');
	await expect(mode(alice, 'Smooth Landing')).toContainText('0 votes');
	await expect(alice.locator('.endgame-vote .standing')).toContainText('1 of 3 votes in');

	// Bob hears it live: the count moves, and nothing is picked on his screen.
	await expect(mode(bob, 'Explosive Finale')).toContainText('1 vote');
	await expect(explosive(bob)).toHaveAttribute('aria-pressed', 'false');
	await expect(mode(bob, 'Explosive Finale')).not.toContainText('Your vote');
	// Bob still owes a vote, and the who-line says so (alice, who has voted, is no longer named).
	await expectHeading(bob, /^Your\s+move\s+·\s+also\s+\w+\.\s+How\s+will\s+the\s+game\s+end\?$/);

	// Alice may change her mind: the pick moves, and so does the tally.
	await smooth(alice).click();
	await expect(smooth(alice)).toHaveAttribute('aria-pressed', 'true');
	await expect(explosive(alice)).toHaveAttribute('aria-pressed', 'false');
	await expect(mode(alice, 'Smooth Landing')).toContainText('1 vote');
	await expect(mode(alice, 'Explosive Finale')).toContainText('0 votes');

	// The last vote closes it, and the panel goes from both screens.
	await smooth(bob).click();
	const last = await carolCtx.request.post(`/api/tables/${id}/ending-vote`, { data: { mode: 'smooth_landing' } });
	expect(last.ok(), "carol's vote").toBeTruthy();
	await expect(panel(alice)).toHaveCount(0);
	await expect(panel(bob)).toHaveCount(0);

	await Promise.all([aliceCtx.close(), bobCtx.close(), carolCtx.close()]);
});
