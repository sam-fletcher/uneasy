import { test, expect } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { flakyAnswers, loseNext, relayNext, OFFLINE } from './helpers/lost_answer';
import { actOK, closeContextsAfterEach, decreeState, forceAndSettle, resolvingDecree } from './helpers/propose_decree';

// An amendment lands, its answer is lost, and no live message tells the page. The words stay for another tap;
// the server refuses that tap (the turn is taken), and the refusal brings the page up to date.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

test('amend: an answer lost after it landed is one turn, and the next tap moves the page on', async ({ browser }) => {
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

	const words = carol.getByPlaceholder('The amended law…');
	const submit = carol.getByRole('button', { name: 'Submit amendment' });
	await words.fill('No private armies, anywhere.');
	await loseNext(carol, /\/amend-decree$/);
	await submit.click();
	await expect(carol.getByText(OFFLINE)).toBeVisible();
	await expect(words).toHaveValue('No private armies, anywhere.');

	await relayNext(carol, /\/amend-decree$/);
	await submit.click();
	// The form goes when the refusal's reread of the plans lands. Not the button: that reads "…"
	// from the tap, and the line about the lost answer is cleared as the tap is sent.
	await expect(words).toHaveCount(0, { timeout: 10_000 });
	await expect(submit).toHaveCount(0);
	await expect(carol.getByText(OFFLINE)).toHaveCount(0);
	await expect(carol.getByText('it is not your turn to amend the law')).toHaveCount(0);

	const state = await decreeState(g, planID);
	expect(state.law_text).toBe('No private armies, anywhere.');
	expect((state as unknown as { amended_by: number[] }).amended_by).toEqual([g.ids.carol]);
});
