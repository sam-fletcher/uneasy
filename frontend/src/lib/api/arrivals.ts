import { apiFetch } from './client';

/** Brings a delayed newcomer to court with their first marginalia, whose retinue they join being
 *  the server's to work out. Their player only, while the row is held on them. */
export function lateArrivalArrive(
	arrivalID: number,
	marginalia: string,
): Promise<{ arrival_id: number; asset_id: number }> {
	return apiFetch(`/late-arrivals/${arrivalID}/arrive`, {
		method: 'POST',
		body: JSON.stringify({ marginalia }),
	});
}
