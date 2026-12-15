import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { Asset, Player, PlayerCardRow, PrologueSheet } from '#lib/api/index.js';
import type { PrologueClaimOutcome } from './claimApply.js';
import { ClaimSheet, type ClaimBody, type ClaimSheetInputs } from './claimSheet.svelte';

// The tile has two cards: C::K (slot 0) and D::7 (slot 1). Viewer is player 1, round 1.
const SHEET: PrologueSheet = {
	type: 'hailing_from',
	display_name: 'Hailing From',
	choice_asset_type: 'Holding',
	choices: [
		{
			id: 'capital',
			name: 'the Capital',
			description: '',
			cards: [
				{ suit: 'C', value: 'K' },
				{ suit: 'D', value: '7' },
			],
		},
	],
};
const CHOICE = SHEET.choices[0];

const player = (id: number, display_name: string) => ({ id, display_name }) as Player;
const held = (player_id: number, suit: 'C' | 'D', value: string, moved_round: number | null = null) =>
	({ id: player_id * 100, game_id: 1, player_id, card_suit: suit, card_value: value, moved_round }) as PlayerCardRow;
const asset = (id: number, suit: string, value: string, name = `asset ${id}`) =>
	({
		id,
		name,
		linked_card_suit: suit,
		linked_card_value: value,
		marginalia: [],
		is_destroyed: false,
	}) as unknown as Asset;

/** A promise the test settles by hand. */
function deferred<T = void>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

const REPLY = { claim: { id: 1 } } as unknown as PrologueClaimOutcome;
const stale = () => new ApiError('This tile changed while you were choosing.', 409);

/** A sheet on a table the test can change, with every outside call recorded and held until the
 *  test lets it go. */
function rig(table: { cards?: PlayerCardRow[]; assets?: Asset[] } = {}) {
	const live = {
		cards: table.cards ?? [],
		assets: table.assets ?? [],
		choice: CHOICE,
		round: 1,
		tileClaimedBy: null as number | null,
	};
	const inputs: ClaimSheetInputs = {
		gameID: 'g1',
		sheet: SHEET,
		get choice() {
			return live.choice;
		},
		get cards() {
			return live.cards;
		},
		get assets() {
			return live.assets;
		},
		players: [player(1, 'alice'), player(2, 'bob'), player(3, 'cy')],
		currentPlayerID: 1,
		get round() {
			return live.round;
		},
		get tileClaimedBy() {
			return live.tileClaimedBy;
		},
	};
	const log: string[] = [];
	const bodies: ClaimBody[] = [];
	const fetches: ReturnType<typeof deferred<{ suggestions: string[] }>>[] = [];
	let answered = 0;
	const chooses: ReturnType<typeof deferred<PrologueClaimOutcome>>[] = [];
	const refreshes: ReturnType<typeof deferred<void>>[] = [];
	const submitted: PrologueClaimOutcome[] = [];
	const sheet = new ClaimSheet(inputs, {
		suggestions: (_gameID, suit) => {
			log.push(`suggestions ${suit}`);
			const reply = deferred<{ suggestions: string[] }>();
			fetches.push(reply);
			return reply.promise;
		},
		choose: (_gameID, body) => {
			log.push('choose');
			bodies.push(body);
			const reply = deferred<PrologueClaimOutcome>();
			chooses.push(reply);
			return reply.promise;
		},
		refresh: () => {
			log.push('refresh');
			const reply = deferred<void>();
			refreshes.push(reply);
			return reply.promise;
		},
		submitted: (o) => submitted.push(o),
	});
	sheet.seedFor(CHOICE.id);
	/** Answer the oldest unanswered suggestion fetch. */
	const answer = async (...names: string[]) => {
		fetches[answered++].resolve({ suggestions: names });
		await flush();
	};
	return { live, sheet, log, bodies, fetches, chooses, refreshes, submitted, answer };
}
type Rig = ReturnType<typeof rig>;

/** Fill every step the sheet asks for, as the player would. */
function fillIn(r: Rig) {
	r.sheet.assetText = 'The Gilded Gate';
	r.sheet.assetMarginalia = 'Always open';
	for (const slot of r.sheet.cardSlots) {
		if (r.sheet.outcomeOf(slot) === 'make') slot.text = `name for ${slot.suit}`;
		if (r.sheet.takeNeedsNote(slot)) slot.note = `why ${slot.suit}`;
	}
}

describe('a re-snapshot keeps what the player typed', () => {
	it('keeps the asset text, a make’s name and a take’s note across a stale refusal', async () => {
		// bob holds C::K (a take of asset 10); D::7 is free (a make).
		const r = rig({ cards: [held(2, 'C', 'K')], assets: [asset(10, 'C', 'K')] });
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.assetText).toBe('The Gilded Gate');
		expect(r.sheet.assetMarginalia).toBe('Always open');
		expect(r.sheet.cardSlots.map((s) => s.text)).toEqual(['', 'name for D']);
		expect(r.sheet.cardSlots.map((s) => s.note)).toEqual(['why C', '']);
	});

	it('keeps a make’s name when the slot becomes ANY, and has it again if the slot turns back', async () => {
		const r = rig();
		fillIn(r);
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[1])).toBe('make');
		// Another claim this round made D::7 (so it is ANY for alice), then the claim is refused.
		r.live.cards = [held(3, 'D', '7', 1)];
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[1])).toBe('any');
		expect(r.sheet.cardSlots[1].text).toBe('name for D'); // in memory, not sent
		// The table turns back (the card is free again) and the next refusal re-reads it.
		r.live.cards = [];
		fillIn(r);
		r.sheet.claim();
		r.chooses[1].reject(stale());
		await flush();
		r.refreshes[1].resolve();
		await flush();
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[1])).toBe('make');
		expect(r.sheet.cardSlots[1].text).toBe('name for D');
	});

	it('keeps a take’s note when the slot is a take of the same asset again, and drops it for another asset', async () => {
		const r = rig({ cards: [held(2, 'C', 'K')], assets: [asset(10, 'C', 'K')] });
		fillIn(r);
		const slot = r.sheet.cardSlots[0];
		expect(slot.note).toBe('why C');
		const refuse = async (i: number) => {
			r.sheet.claim();
			r.chooses[i].reject(stale());
			await flush();
			r.refreshes[i].resolve();
			await flush();
		};
		// The card becomes ANY (moved this round): the note stays in memory.
		r.live.cards = [held(2, 'C', 'K', 1)];
		await refuse(0);
		expect(r.sheet.outcomeOf(slot)).toBe('any');
		expect(slot.note).toBe('why C');
		// bob holds it again, linked to the same asset: the note comes back.
		r.live.cards = [held(2, 'C', 'K')];
		fillIn(r);
		await refuse(1);
		expect(r.sheet.outcomeOf(slot)).toBe('take');
		expect(slot.note).toBe('why C');
		// A different asset is now linked to that card: a note for asset 10 is not for asset 11.
		r.live.assets = [asset(11, 'C', 'K')];
		await refuse(2);
		expect(slot.note).toBe('');
	});

	it('seedFor with the same choice again changes nothing', () => {
		const r = rig();
		r.sheet.assetText = 'typed';
		r.sheet.seedFor(CHOICE.id);
		expect(r.sheet.assetText).toBe('typed');
	});
});

describe('a tile someone else claimed', () => {
	// A 409 because another player claimed this very tile: the refresh puts it in the claim list.
	// Nothing about the sheet's own rows changes, so without this every further tap 409s again.
	it('turns Claim off and says so once the refresh finds the tile claimed', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.live.tileClaimedBy = 2; // bob: the page's reload lands his claim
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.tileTaken).toBe(true);
		expect(r.sheet.error).toContain('claimed by another player');
		// Tapping Claim now sends nothing.
		r.sheet.claim();
		await flush();
		expect(r.chooses).toHaveLength(1);
		expect(r.log.filter((l) => l === 'choose')).toHaveLength(1);
	});

	it("says 'you' when the claim is the player's own, from another device", async () => {
		const r = rig(); // the viewer is player 1
		fillIn(r);
		r.sheet.claim();
		r.live.tileClaimedBy = 1;
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.tileTaken).toBe(true);
		expect(r.sheet.error).toContain('You already claimed this tile');
		expect(r.sheet.error).not.toContain('another player');
	});

	it('stays open for a claim when the refresh finds the tile still free (another card changed)', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.tileTaken).toBe(false);
		r.sheet.claim();
		await flush();
		expect(r.chooses).toHaveLength(2);
	});
});

describe('a stale claim', () => {
	it('shows the banner at once, and re-snapshots only after the refresh resolves', async () => {
		const r = rig();
		fillIn(r);
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[0])).toBe('make');
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		// Refused, and the page is reloading: the banner is up and the sheet still shows the old table.
		expect(r.sheet.error).toBe('This tile changed while you were choosing.');
		expect(r.log).toEqual(['choose', 'refresh']);
		// The reload lands in the props, but the promise has not settled yet: not read.
		r.live.cards = [held(2, 'C', 'K')];
		r.live.assets = [asset(10, 'C', 'K')];
		await flush();
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[0])).toBe('make');
		// Now it settles: the snapshot reads the new hands.
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.outcomeOf(r.sheet.cardSlots[0])).toBe('take');
		expect(r.sheet.takenFor(r.sheet.cardSlots[0])?.id).toBe(10);
	});

	it('reads the table the refresh brought, and loads names only for a slot that became a make', async () => {
		const r = rig({ cards: [held(2, 'C', 'K')], assets: [asset(10, 'C', 'K')] });
		void r.sheet.loadSuggestions();
		await r.answer('x', 'y', 'z'); // opening: D::7 is the only make
		expect(r.sheet.cardSlots.map((s) => s.suggestions)).toEqual([[], ['x', 'y', 'z']]);
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		// While the refresh is out nothing is fetched.
		expect(r.log).toEqual(['suggestions D', 'choose', 'refresh']);
		// The refresh finds C::K released: it is a make now, and has no names yet.
		r.live.cards = [];
		r.refreshes[0].resolve();
		await flush();
		expect(r.log).toEqual(['suggestions D', 'choose', 'refresh', 'suggestions C']); // D keeps its names
		await r.answer('p', 'q', 'r');
		expect(r.sheet.cardSlots.map((s) => s.suggestions)).toEqual([
			['p', 'q', 'r'],
			['x', 'y', 'z'],
		]);
	});

	it('sends the new table’s outcomes with the next claim, not the old one’s', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		expect(r.bodies[0].expected_outcomes.map((o) => o.outcome)).toEqual(['make', 'make']);
		r.chooses[0].reject(stale());
		await flush();
		r.live.cards = [held(3, 'C', 'K', 1)]; // made this round by cy: ANY for alice
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.submitting).toBe(false);
		r.sheet.claim();
		expect(r.bodies[1].expected_outcomes.map((o) => o.outcome)).toEqual(['any', 'make']);
		expect(r.bodies[1].card_assets.map((c) => c.suit)).toEqual(['D']);
	});

	it('shows another refusal’s reason without refreshing', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(new ApiError('Name too long', 400));
		await flush();
		expect(r.sheet.error).toBe('Name too long');
		expect(r.refreshes).toEqual([]);
		expect(r.sheet.submitting).toBe(false);
	});

	it('clears the banner when the next claim starts', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.error).not.toBe('');
		r.sheet.claim();
		expect(r.sheet.error).toBe('');
	});
});

describe('suggestions do not reshuffle while the sheet is open', () => {
	it('fetches each make once, and a second load while they stand fetches nothing', async () => {
		const r = rig();
		const loading = r.sheet.loadSuggestions();
		await r.answer('a', 'b', 'c');
		await r.answer('d', 'e', 'f');
		await loading;
		expect(r.log).toEqual(['suggestions C', 'suggestions D']);
		await r.sheet.loadSuggestions();
		expect(r.log).toEqual(['suggestions C', 'suggestions D']);
		expect(r.sheet.loadingSuggestions).toBe(false);
	});

	it('another player’s claim on the table does not refetch or change what the sheet shows', async () => {
		const r = rig();
		void r.sheet.loadSuggestions();
		await r.answer('a', 'b', 'c');
		await r.answer('d', 'e', 'f');
		fillIn(r);
		const before = r.sheet.steps.map((s) => `${s.key}:${s.outcome}:${s.title}`);
		// bob claims a tile that moves both cards while the sheet is open.
		r.live.cards = [held(2, 'C', 'K', 1), held(2, 'D', '7', 1)];
		r.live.assets = [asset(10, 'C', 'K'), asset(11, 'D', '7')];
		r.live.round = 2;
		await flush();
		expect(r.log).toEqual(['suggestions C', 'suggestions D']);
		expect(r.sheet.steps.map((s) => `${s.key}:${s.outcome}:${s.title}`)).toEqual(before);
		expect(r.sheet.cardSlots.map((s) => s.suggestions)).toEqual([
			['a', 'b', 'c'],
			['d', 'e', 'f'],
		]);
		// The claim still says what the sheet showed: the server's refusal is what announces the change.
		r.sheet.claim();
		expect(r.bodies[0].expected_outcomes.map((o) => o.outcome)).toEqual(['make', 'make']);
		expect(r.bodies[0].card_assets).toHaveLength(2);
	});

	it('a reroll replaces only its own slot’s names', async () => {
		const r = rig();
		void r.sheet.loadSuggestions();
		await r.answer('a', 'b', 'c');
		await r.answer('d', 'e', 'f');
		void r.sheet.reroll(r.sheet.cardSlots[0]);
		expect(r.sheet.rerollingSlotKey).toBe('card:C::K');
		await r.answer('g', 'h', 'i');
		expect(r.sheet.rerollingSlotKey).toBeNull();
		expect(r.sheet.cardSlots.map((s) => s.suggestions)).toEqual([
			['g', 'h', 'i'],
			['d', 'e', 'f'],
		]);
	});
});

describe('two taps on Claim', () => {
	it('send one claim: the second tap while the first is in flight does nothing', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.sheet.claim();
		expect(r.bodies).toHaveLength(1);
		expect(r.sheet.submitting).toBe(true);
		r.chooses[0].resolve(REPLY);
		await flush();
		expect(r.submitted).toEqual([REPLY]);
		expect(r.sheet.submitting).toBe(false);
	});

	it('while the refresh after a refusal is in flight, a tap sends nothing and refreshes nothing', async () => {
		const r = rig();
		fillIn(r);
		r.sheet.claim();
		r.chooses[0].reject(stale());
		await flush();
		expect(r.sheet.submitting).toBe(true); // still, until the new table is read
		r.sheet.claim();
		expect(r.bodies).toHaveLength(1);
		expect(r.refreshes).toHaveLength(1);
		r.refreshes[0].resolve();
		await flush();
		expect(r.sheet.submitting).toBe(false);
		// Once it has settled a tap sends again.
		r.sheet.claim();
		expect(r.bodies).toHaveLength(2);
	});
});

describe('the Claim button before the sheet is ready', () => {
	/** A sheet with the asset named but nothing else, and Claim tapped once. */
	function blocked() {
		const r = rig();
		r.sheet.assetText = 'The Gilded Gate';
		r.sheet.claim();
		return r;
	}

	it('sends nothing and says which steps are missing', () => {
		const r = blocked();
		expect(r.bodies).toEqual([]);
		expect(r.sheet.claimBlockedReason).toMatch(/^Still need: A holding in your homeland, Your new holding, /);
	});

	it('keeps saying it while the draft stands', () => {
		const r = blocked();
		const said = r.sheet.claimBlockedReason;
		expect(said).not.toBe('');
		expect(r.sheet.claimBlockedReason).toBe(said);
	});

	it('retires the note on the next edit', () => {
		const r = blocked();
		expect(r.sheet.claimBlockedReason).not.toBe('');
		r.sheet.assetMarginalia = 'x';
		expect(r.sheet.claimBlockedReason).toBe('');
	});

	it('does not bring the note back when the edit is undone: a letter typed and deleted', () => {
		const r = blocked();
		expect(r.sheet.claimBlockedReason).not.toBe('');
		r.sheet.assetText = 'The Gilded Gatex';
		expect(r.sheet.claimBlockedReason).toBe(''); // the render after the keystroke reads it
		r.sheet.assetText = 'The Gilded Gate'; // backspace: the draft is what it was when Claim was tapped
		expect(r.sheet.claimBlockedReason).toBe('');
	});

	it('says it again when Claim is tapped again', () => {
		const r = blocked();
		r.sheet.assetText = 'The Gilded Gatex';
		expect(r.sheet.claimBlockedReason).toBe('');
		r.sheet.claim();
		expect(r.sheet.claimBlockedReason).toMatch(/^Still need: /);
	});
});

describe('what is typed outlives the sheet', () => {
	let storage: Storage;
	beforeEach(() => {
		const saved = new Map<string, string>();
		storage = {
			get length() {
				return saved.size;
			},
			key: (i: number) => [...saved.keys()][i] ?? null,
			getItem: (k: string) => saved.get(k) ?? null,
			setItem: (k: string, v: string) => saved.set(k, v),
			removeItem: (k: string) => saved.delete(k),
		} as unknown as Storage;
		vi.stubGlobal('window', { localStorage: storage });
	});
	afterEach(() => vi.unstubAllGlobals());

	// bob holds C::K (a take of asset 10); D::7 is free (a make).
	const TABLE = { cards: [held(2, 'C', 'K')], assets: [asset(10, 'C', 'K')] };

	/** Type into a sheet and close it. The component saves from an effect; a test calls it. */
	function typeAndClose(table = TABLE): void {
		const r = rig(table);
		fillIn(r);
		r.sheet.save();
	}

	it('is there when the same claim is opened again, the take’s note included', () => {
		typeAndClose();
		const again = rig(TABLE).sheet;
		expect(again.assetText).toBe('The Gilded Gate');
		expect(again.assetMarginalia).toBe('Always open');
		expect(again.cardSlots.map((s) => s.text)).toEqual(['', 'name for D']);
		expect(again.cardSlots.map((s) => s.note)).toEqual(['why C', '']);
	});

	it('is not offered in another round', () => {
		typeAndClose();
		const later = rig(TABLE);
		later.live.round = 2;
		// The rig seeded at round 1; a fresh sheet is seeded from the live round.
		const sheet = new ClaimSheet(
			{
				gameID: 'g1',
				sheet: SHEET,
				choice: CHOICE,
				cards: TABLE.cards,
				assets: TABLE.assets,
				players: [],
				currentPlayerID: 1,
				round: 2,
				tileClaimedBy: null,
			},
			{
				suggestions: async () => ({ suggestions: [] }),
				choose: async () => REPLY,
				refresh: async () => {},
				submitted: () => {},
			},
		);
		sheet.seedFor(CHOICE.id);
		expect(sheet.assetText).toBe('');
	});

	it('drops a saved note whose asset is no longer the one taken', () => {
		typeAndClose();
		const again = rig({ cards: TABLE.cards, assets: [asset(11, 'C', 'K')] }).sheet;
		expect(again.cardSlots[0].note).toBe('');
		expect(again.assetText).toBe('The Gilded Gate');
	});

	it('is kept when the claim is refused, and forgotten once it is taken', async () => {
		const r = rig(TABLE);
		fillIn(r);
		r.sheet.save();
		r.sheet.claim();
		r.chooses[0].reject(new ApiError('Name it first.', 400));
		await flush();
		expect(rig(TABLE).sheet.assetText).toBe('The Gilded Gate');

		r.sheet.claim();
		r.chooses[1].resolve(REPLY);
		await flush();
		// The sheet is still on screen for a moment, and its effect may run again.
		r.sheet.save();
		expect(rig(TABLE).sheet.assetText).toBe('');
	});

	// The reply can land after the sheet has moved on. What it forgets is what was sent.
	it('forgets the claim that was sent, not the tile the sheet has moved to since', async () => {
		const other = { ...CHOICE, id: 'another' };
		const r = rig(TABLE);
		fillIn(r);
		r.sheet.save();
		r.sheet.claim();
		r.live.choice = other;
		r.sheet.seedFor(other.id);
		r.sheet.assetText = 'The second tile';
		r.sheet.save();
		r.chooses[0].resolve(REPLY);
		await flush();

		expect(rig(TABLE).sheet.assetText).toBe('');
		const moved = rig(TABLE);
		moved.live.choice = other;
		moved.sheet.seedFor(other.id);
		expect(moved.sheet.assetText).toBe('The second tile');
	});

	// What an older or newer build left behind must not stop the sheet opening.
	it.each(['{}', 'null', '[]', 'not json', '{"assetText":"x"}'])('opens blank on a saved claim of %s', (stored) => {
		typeAndClose();
		for (let i = 0; i < storage.length; i++) {
			storage.setItem(storage.key(i)!, JSON.stringify({ v: stored, t: Date.now() }));
		}
		const { sheet } = rig(TABLE);
		expect(sheet.assetText).toBe('');
		expect(sheet.cardSlots.map((s) => s.text)).toEqual(['', '']);
	});

	it('leaves nothing behind when the fields are emptied again', () => {
		const r = rig(TABLE);
		r.sheet.assetText = 'x';
		r.sheet.save();
		r.sheet.assetText = '';
		r.sheet.save();
		expect(storage.length).toBe(0);
	});
});
