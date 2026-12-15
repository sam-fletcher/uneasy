import { apiFetch } from './client';

export type ShakeUpCategory = 'esteem' | 'knowledge' | 'power';

export interface ShakeUpOptionInfo {
	Key: string;
	Category: ShakeUpCategory;
	Description: string;
	NeedsAsset: boolean;
	// Break options also require a marginalia choice: breaking = tearing one
	// marginalia off the target asset.
	NeedsMarginalia: boolean;
	BumpsTrack: string;
}

export interface ShakeUpSpend {
	id: number;
	game_id: number;
	player_id: number;
	category: ShakeUpCategory;
	option_key: string;
	target_asset_id: number | null;
	target_marginalia_id: number | null;
	target_player_id: number | null;
	// claim_title: the chosen title id + freeform marginalia flavor text.
	target_title_id: string | null;
	title_flavor: string | null;
	base_cost: number;
	final_cost: number | null;
	committed_at: string | null;
	// ADR-008 "pay or abandon": set when the spend closed without applying its
	// effect (the chooser declined, or couldn't afford, a raised cost). Mutually
	// exclusive with committed_at.
	abandoned_at: string | null;
	applied: boolean;
	created_at: string;
}

// A title the "Claim a new title" picker may offer (not yet claimed game-wide).
export interface ClaimableTitle {
	id: string;
	name: string;
	description: string;
	in_succession: boolean;
}

export interface ShakeUpTokensRow {
	id: number; // player id
	shake_up_tokens: number;
	/** What they rolled for this act (never below the pool): the reaction screen draws every one of them, the spent ones faint. */
	act_tokens: number;
}

// One pick of a resolved round, as everyone sees it (an open round's picks are sealed: see
// ShakeUpSnapshot.open_spend.picked_ids and my_pick). `move` is the stepper the player set: +n raised
// the extra cost by n, -n lowered it by n, 0 let it stand. `raise` and `lower` are what it committed
// to; `counter` is what it only answered, up to that many raises or lowers (`counter_against` says
// which, '' when counter is 0). `spent` is what took effect and was burned (null until the round
// resolves); `kept` is what was offered and never spent.
export interface ShakeUpPickView {
	player_id: number;
	move: number;
	raise: number;
	lower: number;
	counter: number;
	counter_against: 'raises' | 'lowers' | '';
	spent: number | null;
	kept: number;
}

// A resolved reaction round: where the extra cost stood when it opened and where it ended, every
// pick revealed. The `shake_up.round_resolved` event carries one (as `round`, with `next_round`).
export interface ShakeUpRoundView {
	round: number;
	start_extra: number;
	end_extra: number;
	picks: ShakeUpPickView[];
}

/** What GET /tables/{id}/shake-up returns. */
export type ShakeUpSnapshot = {
	phase: string;
	shake_up_category: ShakeUpCategory | null;
	shake_up_step: number | null;
	tokens: ShakeUpTokensRow[];
	options: ShakeUpOptionInfo[] | null;
	// Titles still unclaimed game-wide, for the "Claim a new title" picker.
	claimable_titles?: ClaimableTitle[];
	open_spend?: {
		spend: ShakeUpSpend;
		// A claim_title spend's title, by name, so the pay screen can write it into the marginalia
		// the spender picks to carry it. null for every other option.
		title_name: string | null;
		// The reaction round the spend is in (1-based). While the window is open it is the round
		// being picked; once it has closed it is the last round, which is in `rounds`.
		round: number;
		// true while the round is being picked; false once the window has closed.
		round_open: boolean;
		// The extra cost (above the base) the open round opened at; once the window has closed, the
		// extra the spender pays. The cost is spend.base_cost + extra.
		extra: number;
		// The first extra the spender can't pay: their remaining tokens + 1, fixed for the spend.
		cant_afford: number;
		// Every resolved round, oldest first, with all picks revealed.
		rounds: ShakeUpRoundView[];
		// Who has picked in the open round. Only the ids: a pick stays sealed until it resolves.
		picked_ids: number[];
		// The viewer's own pick in the open round, or null. Nobody else's is ever sent.
		my_pick: ShakeUpPickView | null;
		// Other players who still hold >=1 token and have no pick in the open round. The spender
		// can't commit while this is non-empty.
		pending_reactor_ids: number[];
		commit_ready: boolean;
	};
	// During the spending step (no open spend), the player whose turn it is
	// to announce, per reverse-rank order. Absent otherwise.
	current_actor?: number;
	// During the rolling step, the player whose turn it is to roll this
	// category, per reverse-rank order. Absent otherwise (or once everyone
	// has rolled).
	current_roller_id?: number;
	// The open shake-up roll's id, if any — full roll state (dice,
	// participants) comes from getActiveRollForGame / getRoll.
	open_roll_id?: number;
};

export function getShakeUp(gameID: string | number): Promise<ShakeUpSnapshot> {
	return apiFetch(`/tables/${gameID}/shake-up`);
}

export function shakeUpSpend(
	gameID: string | number,
	body: {
		option_key: string;
		target_asset_id?: number;
		target_marginalia_id?: number;
		target_player_id?: number;
		target_title_id?: string;
		title_flavor?: string;
	},
): Promise<{ spend: ShakeUpSpend }> {
	return apiFetch(`/tables/${gameID}/shake-up/spend`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

// A reactor's one sealed pick for the open round: `move` is the stepper, +n raises the extra cost by
// n, -n lowers it by n, 0 lets it stand. The part of a move that runs past an end of the line (below
// 0 extra, or past `cant_afford`) is a counteract, worked out by the server. A move can't reach
// further than the picker's own tokens. Nothing is spent until the round resolves. `round` is the
// round the client is looking at; a stale one is a 409. The last pick in resolves the round, and the
// response then carries `round` (revealed) and `next_round`. A second pick in a round is a 409: take
// the first back with shakeUpWithdraw.
export function shakeUpPick(
	gameID: string | number,
	spendID: number,
	round: number,
	move: number,
): Promise<{
	pick: ShakeUpPickView;
	resolved: boolean;
	round?: ShakeUpRoundView;
	next_round?: boolean;
}> {
	return apiFetch(`/tables/${gameID}/shake-up/pick`, {
		method: 'POST',
		body: JSON.stringify({ spend_id: spendID, round, move }),
	});
}

// Takes the caller's own pick back until the round resolves. The last pick in resolves the round, so
// after that (or once the window has closed) this is a 409.
export function shakeUpWithdraw(
	gameID: string | number,
	spendID: number,
	round: number,
): Promise<{ withdrawn: boolean }> {
	return apiFetch(`/tables/${gameID}/shake-up/withdraw`, {
		method: 'POST',
		body: JSON.stringify({ spend_id: spendID, round }),
	});
}

// ADR-008 "pay or abandon": intent is required once the running cost has
// been raised above the base (extra > 0) — "pay" charges the extra tokens
// and applies the effect, "abandon" charges nothing further and applies no
// effect. Ignored when the cost was never raised (the spend auto-commits
// regardless). The server stays authoritative on affordability: a "pay" it
// can't afford is rejected (409), never capped.
//
// `titleNote` is sent only for a claim_title spend on a peer whose four slots are all taken (owner,
// 2026-12-15): the marginalia the spender picked to carry the title, and the words it will read. A
// peer with a free slot sends none, and the server refuses a pick for it.
export function shakeUpCommit(
	gameID: string | number,
	spendID: number,
	intent?: 'pay' | 'abandon',
	titleNote?: { marginaliaID: number; text: string },
): Promise<{ spend_id: number; final_cost: number; outcome: 'committed' | 'abandoned'; forced: boolean }> {
	return apiFetch(`/tables/${gameID}/shake-up/commit`, {
		method: 'POST',
		body: JSON.stringify({
			spend_id: spendID,
			intent,
			...(titleNote ? { title_marginalia_id: titleNote.marginaliaID, title_marginalia_text: titleNote.text } : {}),
		}),
	});
}
