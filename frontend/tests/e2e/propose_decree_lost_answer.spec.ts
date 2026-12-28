import { test, expect } from './fixtures';
import { cleanupGameAfterEach, expectHeading, expectWaitingOn, visitTable } from './helpers';
import { flakyAnswers, loseNext, OFFLINE } from './helpers/lost_answer';
import { actOK, closeContextsAfterEach, decreeState, forceAndSettle, resolvingDecree } from './helpers/propose_decree';

// What this spec is about comes after a roll, so the roll's sheet is closed as it gets in the way.
test.use({ passRollSheets: true });

// An amendment lands, its answer is lost, and no live message tells the page. The page loads the table for
// itself, so it moves on with no second tap.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

test('amend: an answer lost after it landed is one turn, and the page moves on by itself', async ({ browser }) => {
	const { g, planID } = await resolvingDecree(browser, {
		powerOrder: 'alice-last',
		viewport: { width: 375, height: 812 },
	});
	track(g.gameID);
	await actOK(g, 'alice', planID, 'start-debate', { text: 'No private armies within the capital.' });
	const { roll } = await actOK(g, 'bob', planID, 'call-roll');
	await forceAndSettle(g, planID, roll.id, 'mar');
	const carol = await g.ctx.carol.newPage();
	await flakyAnswers(carol, '.'); // no live message reaches her
	await visitTable(carol, g.gameID);

	const submit = carol.getByRole('button', { name: 'Submit amendment' });
	await carol.getByPlaceholder('The amended law…').fill('No private armies, anywhere.');
	await loseNext(carol, /\/amend-decree$/);
	await submit.click();

	await expectWaitingOn(carol, ['bob'], 'carol');
	await expectHeading(carol, 'Waiting on bob. Amend the law');
	await expect(submit).toBeDisabled(); // bob's screen, as a copy
	await expect(carol.getByText(OFFLINE)).toHaveCount(0);

	const state = await decreeState(g, planID);
	expect(state.law_text).toBe('No private armies, anywhere.');
	expect((state as unknown as { amended_by: number[] }).amended_by).toEqual([g.ids.carol]);
});
