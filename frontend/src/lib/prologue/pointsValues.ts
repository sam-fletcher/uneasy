// GENERATED from game/prologue_points_values.json by `make points-values`. Do not edit it:
// edit the JSON, run the command, and commit both. The Go suite fails while the two disagree.
//
// Every number the Prologue's points use (the server alone computes the totals; the client draws them
// and keeps only the per-slot preview, points.ts). What each value means is in
// game/prologue_points_values.go.

/** What a slot with no asset is stored as. */
export type SlotKind = 'moved' | 'held';

export interface PointsValues {
	cardFace: Record<string, number>;
	peerFace: Record<string, number>;
	ownAsset: number;
	noAssetSlot: Record<SlotKind, number>;
	takenFrom: number;
	latenessTotal: number;
	twoPlayerRound3Take: number;
	boardBase: number;
}

export const POINTS_VALUES: PointsValues = {
	cardFace: { A: 99, K: 98, Q: 97, J: 96 },
	peerFace: { A: 95, K: 94, Q: 93, J: 92 },
	ownAsset: 7,
	noAssetSlot: { moved: 16, held: 8 },
	takenFrom: 5,
	latenessTotal: 10,
	twoPlayerRound3Take: 0,
	boardBase: 100,
};
