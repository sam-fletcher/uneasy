// claimSteps.ts — pure step-ledger derivation for ClaimChoiceModal
// (Session 3 of adr/PROLOGUE_CHOOSING_REDESIGN_PLAN.md).
//
// Given the modal's editable draft state (already-formatted titles/summaries
// so this stays decoupled from card-glyph/suit-label formatting), produces
// the ordered list of steps plus each one's completion and collapsed-summary
// text. Completion checks mirror the trim rules that fed the old flat
// `ready` boolean. A make is complete once it is named and a take once the taker has written
// their note on the asset taken (DECISIONS, "Simultaneous Prologue rounds"), unless the asset
// has no room for one (`needsNote` false): then, like a slot with no asset, it is complete from the start. A peer
// (a heart that makes or takes) is not complete without its track, and a made one without its
// marginalia: those are written in its step (peerTrack.ts).
// Auto-advance/manual-reopen of *which* step is currently expanded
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
	/** For a take: whether the taker writes a note on the asset (false when it already holds four
	 *  marginalia, which only a game parked mid-Prologue can leave). Ignored for a make or a slot with no asset. */
	needsNote?: boolean;
	/** The taker's draft note. Ignored unless the outcome is a take that needs one. */
	note?: string;
	/** A heart that makes or takes gains a peer: the step is complete only once its gainer has
	 *  picked the track it serves on (`track`). Ignored for any other slot. */
	needsTrack?: boolean;
	track?: string | null;
	/** A made peer also writes how it serves, in a marginalia (`peerNote`). Ignored unless set. */
	needsPeerNote?: boolean;
	peerNote?: string;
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
	 *  nothing entered yet to summarize. Unused for a slot with no asset and a take with no note to
	 *  write, which render their own rich (italic-asset-name) line straight from
	 *  stealPreview rather than a plain-string summary. */
	summary: string;
	/** A card step's outcome; 'make' for every other step (they are written, like a make). */
	outcome: SlotOutcome;
}

export function deriveClaimSteps(input: ClaimStepsInput): ClaimStep[] {
	const steps: ClaimStep[] = [];

	// What the player claims comes first (a title, a law, a rumor), then the asset it gives them:
	// the printed sheets run in that order (pp. 34–35), and the law's words stay in view above the
	// resource they grant (DECISIONS, Screen anatomy, "Laws and rumors explained"). The steps can
	// still be opened in any order. Hailing From has no such step, so its asset is first.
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

	steps.push({
		key: 'asset',
		kind: 'asset',
		title: input.assetTitle,
		complete: !!input.assetText.trim() && !!input.assetMarginalia.trim(),
		summary: input.assetText.trim(),
		outcome: 'make',
	});

	for (const c of input.cards) {
		const written = c.outcome === 'make' ? c.text : c.outcome === 'take' && c.needsNote ? (c.note ?? '') : null;
		steps.push({
			key: `card:${c.key}`,
			kind: 'card',
			title: c.title,
			// A peer is complete only with its track, and a made one with its marginalia as well.
			complete:
				(written === null || !!written.trim()) &&
				(!c.needsTrack || !!c.track) &&
				(!c.needsPeerNote || !!(c.peerNote ?? '').trim()),
			summary: written?.trim() ?? '',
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
