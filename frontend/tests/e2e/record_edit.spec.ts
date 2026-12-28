import { test, expect, expectFailedRequest, type Page } from './fixtures';
import { cleanupGameAfterEach, openRecordTab, visitTable } from './helpers';
import { playerContext, seedGame } from './helpers/endgame';
import { sleepySocket } from './helpers/make_demands';
import {
	actOK,
	assets,
	closeContextsAfterEach,
	forceAndSettle,
	openAll,
	resolvingDecree,
	type PDGame,
} from './helpers/propose_decree';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// Only whoever typed an entry may edit it, until the next row begins (RULINGS, Turns, scenes and the
// record). Who typed what is the server's (its integration tests); this is what each player's own open
// page does: a law with two typers, a bystander, the button arriving with no reload and going when the
// row advances, and a save that comes too late. The other writers have theirs beside their plans
// (seek_answers, spread_rumors, make_demands).

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const LAW = 'No private armies within the capital.';
const REFUSAL = 'A new row has started, so this law can no longer be changed.';

const lists = (page: Page) => page.locator('.laws-rumors');
const editButton = (page: Page) => lists(page).getByRole('button', { name: 'Edit' });

async function currentRow(g: PDGame): Promise<number> {
	const res = await g.ctx.alice.request.get(`/api/tables/${g.gameID}/state`);
	return ((await res.json()) as { game: { current_row: number } }).game.current_row;
}

test('a decree’s text is its preparer’s and its addendum its signatory’s, until the next row', async ({ browser }) => {
	// Everyone outranks alice, so bob signs.
	const { g, planID } = await resolvingDecree(browser, {
		powerOrder: 'alice-last',
		viewport: { width: 375, height: 812 },
	});
	track(g.gameID);
	const { alice, bob, carol } = await openAll(g);
	for (const page of [alice, bob, carol]) await openRecordTab(page, 'Laws');
	// The seeded Prologue law stands first, closed: its row is long past.
	await expect(lists(alice).locator('.lr-item')).toHaveCount(1);

	await actOK(g, 'alice', planID, 'start-debate', { text: LAW });
	const { roll } = await actOK(g, 'bob', planID, 'call-roll');
	// Three sit on the council, so a make needs more dice than alice starts with.
	const skipped = await g.ctx.alice.request.post(`/api/rolls/${roll.id}/skip-vote`);
	expect(skipped.ok(), `skip-vote failed: ${await skipped.text()}`).toBeTruthy();
	const spares = (await assets(g)).filter((a) => a.owner_id === g.ids.alice && !a.is_leveraged);
	for (const a of spares.slice(0, 3)) {
		const leveraged = await g.ctx.alice.request.post(`/api/rolls/${roll.id}/leverage`, { data: { asset_id: a.id } });
		expect(leveraged.ok(), `leverage failed: ${await leveraged.text()}`).toBeTruthy();
	}
	await forceAndSettle(g, planID, roll.id, 'make');
	await actOK(g, 'bob', planID, 'set-addendum', { connector: 'and', addendum: 'salt is exempt' });
	await actOK(g, 'alice', planID, 'enact-law', { resource_name: 'Salt Tax', resource_marginalia: ['levied'] });

	// The law arrives on the open pages, and with it each typer's button.
	for (const page of [alice, bob, carol]) await expect(lists(page)).toContainText(LAW);
	await expect(editButton(alice)).toBeVisible();
	await expect(editButton(bob)).toBeVisible();
	await expect(editButton(carol)).toHaveCount(0);

	// Each form holds only its own part; the other stands as words.
	const lawText = (page: Page) => lists(page).getByRole('textbox', { name: 'Law text' });
	const addendum = (page: Page) => lists(page).getByRole('textbox', { name: 'Addendum' });
	await editButton(alice).click();
	await expect(lawText(alice)).toHaveValue(LAW);
	await expect(addendum(alice)).toHaveCount(0);
	await expect(lists(alice)).toContainText('salt is exempt');
	await editButton(bob).click();
	await expect(addendum(bob)).toHaveValue('and salt is exempt');
	await expect(lawText(bob)).toHaveCount(0);
	await expect(lists(bob)).toContainText(LAW);

	// bob saves while alice is half way through hers: her words stay, his arrive.
	await lawText(alice).fill('No private armies anywhere.');
	await addendum(bob).fill('but salt is taxed');
	await lists(bob).getByRole('button', { name: 'Save' }).click();
	await expect(addendum(bob)).toHaveCount(0);
	await expect(lists(carol)).toContainText('salt is taxed');
	await expect(lists(alice)).toContainText('salt is taxed');
	await expect(lawText(alice)).toHaveValue('No private armies anywhere.');

	await expect(editButton(bob)).toBeVisible();
	const moved = await g.ctx.alice.request.post('/api/dev/advance-row', {
		data: { game_id: g.gameID, advance_to: (await currentRow(g)) + 1 },
	});
	expect(moved.ok(), `advance-row failed: ${await moved.text()}`).toBeTruthy();

	await expect(editButton(bob)).toHaveCount(0);
	await expect(lawText(alice)).toHaveValue('No private armies anywhere.');
	expectFailedRequest({ status: 409, path: /\/api\/laws\/\d+$/ });
	await lists(alice).getByRole('button', { name: 'Save' }).click();
	await expect(lists(alice).getByText(REFUSAL)).toBeVisible();
	await expect(lawText(alice)).toHaveValue('No private armies anywhere.');
	await lists(alice).getByRole('button', { name: 'Cancel' }).click();
	await expect(lists(alice)).toContainText(LAW);
	await expect(editButton(alice)).toHaveCount(0);
});

test('a phone that slept through the row’s end loses the button when it wakes', async ({ browser }) => {
	// The seeded Prologue law is alice's to edit on Row 1.
	const seeded = await seedGame({ phase: 'main_event', players: ['alice', 'bob'] });
	track(seeded.game_id);
	const ctx = await playerContext(browser, 'alice');
	try {
		const page = await ctx.newPage();
		await visitTable(page, seeded.game_id);
		const socket = await sleepySocket(page);
		await openRecordTab(page, 'Laws');
		await expect(editButton(page)).toBeVisible();

		socket.sleep();
		const moved = await ctx.request.post('/api/dev/advance-row', {
			data: { game_id: seeded.game_id, advance_to: 2 },
		});
		expect(moved.ok(), `advance-row failed: ${await moved.text()}`).toBeTruthy();
		await socket.wake();

		await expect(editButton(page)).toHaveCount(0);
	} finally {
		await ctx.close();
	}
});
