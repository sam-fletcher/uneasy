// assetNamePlaceholder.ts — the placeholder of every box that names a new asset: "Name your new
// resource asset…". The owner's words, for every such box in the Prologue and in plans, with the
// asset's type said in words rather than left to an icon (DECISIONS, Screen anatomy, "Laws and
// rumors explained"). One function, so no box words it its own way.

/** `type` is the asset's type in any case ("resource", "Holding"). `forOther` is for a box naming
 *  an asset that goes to someone else (Propose Decree's resource, Spread Propaganda's artifact or
 *  Host Festivity's introduced peer, when the plan's assets go to another player): "your" would be
 *  wrong there. */
export function assetNamePlaceholder(type: string, forOther = false): string {
	return `Name ${forOther ? 'the' : 'your'} new ${type.toLowerCase()} asset…`;
}
