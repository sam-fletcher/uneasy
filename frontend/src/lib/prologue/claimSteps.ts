// claimSteps.ts — pure step-ledger derivation for ClaimChoiceModal
// (Session 3 of adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md).
//
// Given the modal's editable draft state (already-formatted titles/summaries
// so this stays decoupled from card-glyph/suit-label formatting), produces
// the ordered list of steps plus each one's completion and collapsed-summary
// text. Completion checks mirror the trim rules that fed the old flat
// `ready` boolean; take and ANY card steps are always complete (there's
// nothing to write: only a make names an asset). Auto-advance/manual-reopen of *which* step is currently expanded
// is transient UI state, not derived data, so it stays in the component.

import type { SlotOutcome } from './choosing';

export type ClaimStepKind = 'asset' | 'marginalia' | 'card';

export interface ClaimCardStepInput {
	/** Stable id for this card, e.g. "H::K" — survives re-derivation. */
	key: string;
	title: string;
	/** What the claim does with this card (choosing.ts, slotOutcome). Only a make is written. */
	outcome: SlotOutcome;
	/** The player's draft text. Ignored (should be '') unless the outcome is a make. */
	text: string;
}

export interface ClaimStepsInput {
	assetTitle: string;
	assetText: string;
	assetMarginalia: string;
	/** Null when this sheet type has no second-step text field
	 *  (hailing_from). */
	marginalia: { title: string; text: string } | null;
	cards: ClaimCardStepInput[];
}

export interface ClaimStep {
	key: string;
	kind: ClaimStepKind;
	title: string;
	complete: boolean;
	/** One-line text for the collapsed view. Empty while incomplete — there's
	 *  nothing entered yet to summarize. Unused for take and ANY card steps, which
	 *  render their own rich (italic-asset-name) line straight from
	 *  stealPreview rather than a plain-string summary. */
	summary: string;
	/** A card step's outcome; 'make' for every other step (they are written, like a make). */
	outcome: SlotOutcome;
}

export function deriveClaimSteps(input: ClaimStepsInput): ClaimStep[] {
	const steps: ClaimStep[] = [
		{
			key: 'asset',
			kind: 'asset',
			title: input.assetTitle,
			complete: !!input.assetText.trim() && !!input.assetMarginalia.trim(),
			summary: input.assetText.trim(),
			outcome: 'make',
		},
	];

	if (input.marginalia) {
		steps.push({
			key: 'marginalia',
			kind: 'marginalia',
			title: input.marginalia.title,
			complete: !!input.marginalia.text.trim(),
			summary: input.marginalia.text.trim(),
			outcome: 'make',
		});
	}

	for (const c of input.cards) {
		steps.push({
			key: `card:${c.key}`,
			kind: 'card',
			title: c.title,
			complete: c.outcome !== 'make' || !!c.text.trim(),
			summary: c.outcome === 'make' ? c.text.trim() : '',
			outcome: c.outcome,
		});
	}

	return steps;
}

/**
 * The claim modal's open step after `key`'s header is pressed: pressing the
 * open step shuts it (so its up chevron means "tap to close"), pressing a
 * shut one opens it and shuts the rest. `null` means every step is shut.
 */
export function toggleStep(open: string | null, key: string): string | null {
	return open === key ? null : key;
}
