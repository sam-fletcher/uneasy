import { test, expect } from './fixtures';
import { cleanupGameAfterEach, visitTable } from './helpers';
import { seedWarGame, runScene, closeContextsAfterEach } from './helpers/make_war';

// Spread Rumors preparation: a rumor's text is never streamed to the table as it is typed.
// While the preparer fills in the form, every other player's read-only mirror is fed a live
// draft over the socket, so the draft is as public as anything the server says. The rumor can
// be kept secret, and the box that says so can be ticked after the text is typed, by which
// time every watcher would already have read it. Showing words as they are typed is the least
// important thing a watcher's screen does, so the draft carries the target, the secret flag
// and the holder, and never the text. The text reaches the table when the plan is prepared.
//
// Driven on a phone, as alice (preparing) and carol (watching), by what carol's own socket is
// sent. The server also strips the text for a tab still running an older client
// (hub/prepare_plan_draft_test.go); this spec drives the current client end to end.

const track = cleanupGameAfterEach();
closeContextsAfterEach();

const PHONE = { width: 375, height: 1500 };
const RUMOR = 'The Duchess waters her own wine with hemlock.';
const MORE = ' She keeps the cellar key on a chain.';
// The form's draft debounce (plans/rumors/PrepForm.svelte emitTimer), and a little over.
const DRAFT_DEBOUNCE_MS = 200;

test("a rumor's text is never sent to a watcher: typed first, ticked after, or unticked again", async ({ browser }) => {
	const g = await seedWarGame(browser, PHONE);
	track(g.gameID);
	await runScene(g);

	// Open the pages by hand: carol's socket must be listened to from its first frame.
	const alice = await g.ctx.alice.newPage();
	// Alice's drafts go out on a 150ms debounce (the form's emitTimer): her page runs on the
	// fake clock, so the debounce fires when the test says, not after a sleep.
	await alice.clock.install();
	const carol = await g.ctx.carol.newPage();
	const drafts: string[] = [];
	carol.on('websocket', (ws) =>
		ws.on('framereceived', (f) => {
			const s = typeof f.payload === 'string' ? f.payload : f.payload.toString();
			if (s.includes('"prepare_plan.draft"')) drafts.push(s);
		}),
	);
	await visitTable(alice, g.gameID);
	await visitTable(carol, g.gameID);

	await alice.getByText('Spread Rumors', { exact: true }).click();
	await alice.getByRole('button', { name: 'bob', exact: true }).first().click();

	const aliceBox = alice.getByRole('textbox', { name: 'Rumor', exact: true });
	const carolBox = carol.getByRole('textbox', { name: 'Rumor', exact: true });
	// Carol's copy draws the box as alice has it, always empty. Its checkbox follows the draft,
	// so it says which state has reached her.
	const carolSecret = carol.getByRole('checkbox', { name: 'Keep it secret for now' });

	// Typing an open rumor: carol's box stays empty.
	await aliceBox.fill(RUMOR);
	await alice.clock.runFor(DRAFT_DEBOUNCE_MS); // the draft a change sends has gone out
	await expect(carol.getByRole('button', { name: 'bob', exact: true }).first()).toHaveAttribute(
		'aria-pressed',
		'true',
		{
			timeout: 10_000,
		},
	);
	await expect(carolBox).toHaveValue('');

	// Ticking the box after typing: the tick reaches her, and the text was never there to wipe.
	await alice.getByText('Keep it secret for now').click();
	await expect(carolSecret).toBeChecked({ timeout: 10_000 });
	await expect(carolBox).toHaveValue('');

	// More typing while ticked, then unticking again: the text is still not sent.
	await aliceBox.fill(RUMOR + MORE);
	await alice.clock.runFor(DRAFT_DEBOUNCE_MS); // were the text sent, it would have gone by now
	await alice.getByText('Keep it secret for now').click();
	await expect(carolSecret).not.toBeChecked({ timeout: 10_000 });
	await expect(carolBox).toHaveValue('');
	// No wait before the checks below: carol's socket delivers in order, and the draft that
	// unticked the box has reached her, so every draft sent before it has too.

	// Every draft carol was sent, in every state, is free of the rumor. The flag still flows.
	expect(
		drafts.some((f) => f.includes('"keep_secret":true')),
		'a draft saying the rumor is secret',
	).toBe(true);
	expect(
		drafts.some((f) => f.includes('"keep_secret":false')),
		'a draft saying it is not',
	).toBe(true);
	for (const frame of drafts) {
		expect(frame).not.toContain('hemlock');
		expect(frame).not.toContain('cellar');
		expect(frame).not.toContain('"notes"');
	}
});
