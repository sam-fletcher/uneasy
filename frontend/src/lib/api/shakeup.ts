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

export interface ShakeUpAdjustmentRow {
	id: number;
	spend_id: number;
	player_id: number;
	adjustment: number;
	created_at: string;
}

export interface ShakeUpTokensRow {
	id: number; // player id
	shake_up_tokens: number;
}

// A reactor's explicit "let it stand" on an open spend (ruling 5's reaction
// gate — see shakeUpPass).
export interface ShakeUpPassRow {
	id: number;
	spend_id: number;
	player_id: number;
	created_at: string;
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
		adjustments: ShakeUpAdjustmentRow[];
		// Every other token-holding player's explicit pass on this spend.
		passes: ShakeUpPassRow[];
		// Other players who still hold ≥1 token and haven't yet reacted
		// (adjusted or passed) — the spender can't commit while this is non-empty.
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
	}
): Promise<{ spend: ShakeUpSpend }> {
	return apiFetch(`/tables/${gameID}/shake-up/spend`, {
		method: 'POST',
		body: JSON.stringify(body)
	});
}

export function shakeUpAdjust(
	gameID: string | number,
	spendID: number,
	adjustment: 1 | -1
): Promise<{ adjustment: ShakeUpAdjustmentRow }> {
	return apiFetch(`/tables/${gameID}/shake-up/adjust`, {
		method: 'POST',
		body: JSON.stringify({ spend_id: spendID, adjustment })
	});
}

// ADR-008 "pay or abandon": intent is required once the running cost has
// been raised above the base (extra > 0) — "pay" charges the extra tokens
// and applies the effect, "abandon" charges nothing further and applies no
// effect. Ignored when the cost was never raised (the spend auto-commits
// regardless). The server stays authoritative on affordability: a "pay" it
// can't afford is rejected (409), never capped.
export function shakeUpCommit(
	gameID: string | number,
	spendID: number,
	intent?: 'pay' | 'abandon'
): Promise<{ spend_id: number; final_cost: number; outcome: 'committed' | 'abandoned'; forced: boolean }> {
	return apiFetch(`/tables/${gameID}/shake-up/commit`, {
		method: 'POST',
		body: JSON.stringify({ spend_id: spendID, intent })
	});
}

// Records that the caller reviewed the open spend and declines to adjust it
// further ("lets it stand") — one of the two ways (adjust or pass) a reactor
// clears themselves from the commit gate. Passing again while the gate is open
// is a no-op success. The spender may not call this on their own spend (403),
// and once the gate has closed the cost is fixed: adjust and pass are a 409.
export function shakeUpPass(
	gameID: string | number,
	spendID: number
): Promise<{ pass: ShakeUpPassRow }> {
	return apiFetch(`/tables/${gameID}/shake-up/pass`, {
		method: 'POST',
		body: JSON.stringify({ spend_id: spendID })
	});
}
