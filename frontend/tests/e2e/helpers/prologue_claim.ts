// How a spec gets a game into the middle of the Prologue, and how it claims once there.
//
// Two ways in, and a claim driver for each:
//
//   - the dev seeds (`seedPrologueChoosing`, `seedPrologueLastClaim`): the server makes the claims
//     itself, through the real claim route, over a fixed pick list (handler/dev_prologue.go). Use
//     these when the subject is the state, and you only need to be standing in it.
//   - a table of your own (`openPrologue`), then `claimTurns` for the picks the spec chooses. Use
//     this when the spec cares which tile each player took.
//
// `claimTurns` keeps its place on the seats (`Seat.claimed`), so a second call carries on from the
// first and never picks a tile that is already claimed. It used to restart its counters on every call,
// in each of the six specs that carried a copy.
//
// The server refuses a claim that carries no `expected_outcomes` (and one whose outcomes differ from
// its own), so a spec that claims has to say what the picker showed. The rule is game/prologue_slots.go;
// src/lib/prologue/choosing.ts (slotOutcome) is the client's copy of it, and `expectedOutcomes` calls that
// one, so there is one copy in the browser side and the server's refusal checks it.

import {
	expect,
	request as pwRequest,
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
} from '../fixtures';
import { slotOutcome } from '../../../src/lib/prologue/choosing';
import { E2E } from '../baseUrl';

type Card = { suit: string; value: string };

export type Seat = { name: string; id: number; ctx: BrowserContext; page: Page; claimed: number };

/** A tile to claim: the sheet it is on, and its name. */
export type Pick = [sheet: string, name: string];

/**
 * Opens every claim in the chat: a Prologue claim is one row there, shut until tapped, and its lines are
 * drawn only while it is open (decisions/the-prologues-chat.md). It waits for a row first, so a check
 * that something is not in the lines can't pass on a feed that hasn't drawn them.
 */
export async function openClaims(feed: Locator): Promise<void> {
	await expect(feed.locator('.claim-row').first()).toBeVisible();
	const shut = feed.locator('.claim-row[aria-expanded="false"]');
	while ((await shut.count()) > 0) await shut.first().click();
}

/** What a claimant's picker would show for each card of a tile: make, take or ANY. */
export async function expectedOutcomes(
	req: APIRequestContext,
	gameID: number,
	playerID: number,
	choice: { cards: Card[] },
): Promise<{ suit: string; value: string; outcome: 'make' | 'take' | 'any' }[]> {
	const { cards } = await (await req.get(`/api/tables/${gameID}/prologue/cards`)).json();
	const { round } = await (await req.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	return choice.cards.map((c) => ({
		suit: c.suit,
		value: c.value,
		outcome: slotOutcome(
			cards.find((h: { card_suit: string; card_value: string }) => h.card_suit === c.suit && h.card_value === c.value),
			playerID,
			round,
		),
	}));
}

/** A note for every card of a tile, for a claim made over the API. The server reads one only for a
 *  card that is a take (it refuses a take with none), and ignores the rest, so a spec that does not
 *  know which of its cards will be takes can send one for each. */
export function takeNotes(choice: { cards: Card[] }): { suit: string; value: string; text: string }[] {
	return choice.cards.map((c) => ({ suit: c.suit, value: c.value, text: 'Because the tile says so' }));
}

/** The track and marginalia a peer needs, for a claim made over the API: the server reads them only for
 *  a heart that makes (both) or takes (the track). Sent for every card, and always as arrays, since a
 *  body with no `peer_tracks` field is a tab from before tracks and gets the reload 409. */
export function peerFields(choice: { cards: Card[] }): {
	peer_tracks: { suit: string; value: string; track: string }[];
	peer_notes: { suit: string; value: string; text: string }[];
} {
	return {
		peer_tracks: choice.cards.map((c) => ({ suit: c.suit, value: c.value, track: 'power' })),
		peer_notes: choice.cards.map((c) => ({ suit: c.suit, value: c.value, text: 'Keeps the garrison loyal' })),
	};
}

/** Finish the peer steps an open claim sheet shows, as a player would: for each heart that makes or takes, open
 *  its step, pick Power, and for a made peer write the marginalia its question asks for. A sheet with no peer
 *  steps is left as it is. */
export async function completePeerSteps(sheet: Locator): Promise<void> {
	const steps = sheet.locator('.step.disclosure').filter({ has: sheet.page().locator('.peer-pick') });
	for (let i = 0; i < (await steps.count()); i++) {
		const step = steps.nth(i);
		const header = step.locator('.step-header');
		const wasOpen = (await header.getAttribute('aria-expanded')) === 'true';
		if (!wasOpen) await header.click();
		await step.getByRole('button', { name: 'Power', exact: true }).click();
		const box = step.getByRole('textbox', { name: /^How does/ });
		if ((await box.count()) > 0) await box.fill('Keeps the garrison loyal to you');
		if (!wasOpen) await header.click(); // leave the sheet as it was found
	}
}

/** Alice takes Power cards (clubs); bob and carol take none, so they are tied at zero on Power. */
export const PICKS: Record<string, Pick[]> = {
	alice: [
		['titles', 'The Monarch'],
		['titles', 'The Paramour'],
		['laws_rumors', 'Popular Law'],
	],
	bob: [
		['hailing_from', 'In the Capital'],
		['hailing_from', 'By the Seaside'],
		['hailing_from', 'Near the Enemy'],
	],
	carol: [
		['hailing_from', 'In the Woods'],
		['hailing_from', 'In the Mountains'],
		['hailing_from', 'A Place Far Away'],
	],
};

/** One claim, made over the API by `req` (the claimant's own session) on the tile called `name`, with a
 *  text for everything the claim could ask for. `n` only varies the texts (a card's name is `Card ${n}.${j}`,
 *  so a spec that reads a card back by name passes the tile's id). Returns the claim's reply.
 *
 *  It does not advance `Seat.claimed`: only `claimTurns` does. A spec that mixes the two must account for
 *  the tiles it claimed here, or a later `claimTurns` starts from the wrong place in the pick list. */
export async function claimTile(
	req: APIRequestContext,
	gameID: number,
	playerID: number,
	sheetType: string,
	name: string,
	n: number | string,
): Promise<{ cards: unknown[] }> {
	const sheets = await (await req.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	const sheet = sheets.sheets.find((s: { type: string }) => s.type === sheetType);
	const choice = sheet.choices.find((c: { name: string }) => c.name === name);
	const res = await req.post(`/api/tables/${gameID}/prologue/choose`, {
		data: {
			sheet_type: sheetType,
			tile_id: choice.id,
			asset_text: `${name} Holdfast ${n}`,
			asset_marginalia: [`a note about ${name}`],
			expected_outcomes: await expectedOutcomes(req, gameID, playerID, choice),
			take_notes: takeNotes(choice),
			...peerFields(choice),
			card_assets: choice.cards.map((c: Card, j: number) => ({
				suit: c.suit,
				value: c.value,
				text: `Card ${n}.${j}`,
			})),
			...(sheetType === 'titles' ? { marginalia_text: 'Wears the title heavily' } : {}),
			...(sheetType === 'laws_rumors' ? { law_or_rumor_text: 'No one sits before the crown does.' } : {}),
		},
	});
	expect(res.ok(), `claim ${name}: ${await res.text()}`).toBeTruthy();
	return res.json();
}

/** Claim tiles one after another until `count` more have been made, each by the first player still owed,
 *  taking the next of `picks[seat name]` that seat has not used. The place in each seat's list is kept on
 *  the seat, so a later call (with the same `picks`) carries on where this one stopped. */
export async function claimTurns(
	gameID: number,
	seats: Record<string, Seat>,
	count: number,
	picks: Record<string, Pick[]> = PICKS,
): Promise<void> {
	const first = Object.values(seats)[0];
	for (let k = 0; k < count; k++) {
		const sheets = await (await first.ctx.request.get(`/api/tables/${gameID}/prologue/sheets`)).json();
		const who = Object.values(seats).find((s) => s.id === sheets.current_player_id);
		expect(who, `player ${sheets.current_player_id} is not one of the seats`).toBeTruthy();
		const seat = who!;
		const pick = picks[seat.name][seat.claimed];
		expect(pick, `${seat.name} has no pick number ${seat.claimed + 1}`).toBeTruthy();
		await claimTile(seat.ctx.request, gameID, seat.id, pick[0], pick[1], `${seat.name}${seat.claimed}`);
		seat.claimed++;
	}
}

/** A seat for each of `names` in a table that is already made: its own browser context, logged in, and
 *  a page. `players` is the table's roster (the seed's reply, or GET /api/tables/{id}), which says each
 *  seat's player id. `claimed` is how many of their picks are already made. */
export async function seatPlayers(
	browser: Browser,
	players: { id: number; display_name: string }[],
	viewport: { width: number; height: number },
	claimed: Record<string, number> = {},
): Promise<Record<string, Seat>> {
	const seats: Record<string, Seat> = {};
	for (const p of players) {
		const ctx = await browser.newContext({ baseURL: E2E, viewport });
		expect((await ctx.request.post(`/api/dev/login?username=${p.display_name}`)).ok()).toBeTruthy();
		seats[p.display_name] = {
			name: p.display_name,
			id: p.id,
			ctx,
			page: await ctx.newPage(),
			claimed: claimed[p.display_name] ?? 0,
		};
	}
	return seats;
}

/** A table in the Prologue's first round, made as players make one (create, join, start), with a seat for
 *  each of `names`. `track` is the spec's `cleanupGameAfterEach()`. */
export async function openPrologue(
	browser: Browser,
	track: (gameID: number) => void,
	viewport: { width: number; height: number },
	names: string[] = ['alice', 'bob', 'carol'],
): Promise<{ gameID: number; seats: Record<string, Seat> }> {
	const seats = await seatPlayers(
		browser,
		names.map((n) => ({ id: 0, display_name: n })),
		viewport,
	);
	const host = seats[names[0]].ctx.request;
	const { game } = await (await host.post('/api/tables')).json();
	track(game.id);
	for (const n of names.slice(1)) {
		await seats[n].ctx.request.post('/api/tables/join', { data: { join_code: game.join_code } });
	}
	await host.post(`/api/tables/${game.id}/start-prologue`);
	const { players } = await (await host.get(`/api/tables/${game.id}`)).json();
	for (const n of names) {
		seats[n].id = players.find((p: { display_name: string }) => p.display_name === n).id;
	}
	return { gameID: game.id, seats };
}

/** The seeded counterpart of `openPrologue`: a table mid-round made by `seedPrologueChoosing`, with a seat
 *  for each player in the seed (alice, bob and carol by default). The seed made the earlier claims, so each
 *  seat's `claimed` starts at 0; a spec that goes on with `claimTurns` on a seeded table would start the pick
 *  list again, and must not. `track` is the spec's `cleanupGameAfterEach()`. */
export async function openSeededChoosing(
	browser: Browser,
	track: (gameID: number) => void,
	viewport: { width: number; height: number },
	opts: { round?: number; claims?: number },
	names: string[] = ['alice', 'bob', 'carol'],
): Promise<{ gameID: number; seats: Record<string, Seat> }> {
	const { gameID, players } = await seedPrologueChoosing(names, opts);
	track(gameID);
	return { gameID, seats: await seatPlayers(browser, players, viewport) };
}

// ── The dev seeds ─────────────────────────────────────────────────────────────

export type SeededTable = {
	gameID: number;
	players: { id: number; display_name: string; is_facilitator: boolean }[];
};

async function seed(body: Record<string, unknown>): Promise<SeededTable> {
	const fixture = await pwRequest.newContext({ baseURL: E2E });
	try {
		const res = await fixture.post('/api/dev/seed', { data: body });
		expect(res.ok(), `seed ${JSON.stringify(body)}: ${await res.text()}`).toBeTruthy();
		const out = await res.json();
		return { gameID: out.game_id, players: out.players };
	} finally {
		await fixture.dispose();
	}
}

/** A table mid-round: `round` (1–3, default 1) is open and `claims` players (default 1) have claimed in it.
 *  The earlier rounds are complete. Made by the real claim route, over the fixed pick list in
 *  handler/dev_prologue.go; players claim in seat order. */
export function seedPrologueChoosing(
	names: string[],
	opts: { round?: number; claims?: number } = {},
): Promise<SeededTable> {
	return seed({ phase: 'prologue_choosing', players: names, ...opts });
}

/** Round 3 with one claim left: the next claim ranks everyone and the game goes straight to the closing. */
export function seedPrologueLastClaim(names: string[]): Promise<SeededTable> {
	return seed({ phase: 'prologue_last_claim', players: names });
}
