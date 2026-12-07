import { apiFetch } from './client';

/** Ends the turn-scene with the line the Public Record keeps for it (required). */
export function endScene(gameID: string | number, recordLine: string): Promise<{ row_number: number }> {
	return apiFetch(`/tables/${gameID}/end-scene`, {
		method: 'POST',
		body: JSON.stringify({ record_line: recordLine }),
	});
}

/**
 * Focus player refreshes up to current_row leveraged assets.
 * Pass an empty array to take the "refresh nothing" action.
 */
export function refreshAssets(gameID: string | number, assetIDs: number[]): Promise<{ refreshed: number[] }> {
	return apiFetch(`/tables/${gameID}/refresh-assets`, {
		method: 'POST',
		body: JSON.stringify({ asset_ids: assetIDs }),
	});
}
