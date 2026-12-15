import { describe, it, expect } from 'vitest';
import { deriveClaimSteps, toggleStep, type ClaimStepsInput } from './claimSteps';

function baseInput(overrides: Partial<ClaimStepsInput> = {}): ClaimStepsInput {
	return {
		assetTitle: 'Your new artifact asset',
		assetText: '',
		assetMarginalia: '',
		marginalia: null,
		cards: [],
		...overrides,
	};
}

describe('deriveClaimSteps', () => {
	it('the asset step needs both name and marginalia to be complete', () => {
		expect(deriveClaimSteps(baseInput()).find((s) => s.key === 'asset')!.complete).toBe(false);
		expect(
			deriveClaimSteps(baseInput({ assetText: 'Crown', assetMarginalia: '' })).find((s) => s.key === 'asset')!.complete,
		).toBe(false);
		expect(
			deriveClaimSteps(baseInput({ assetText: 'Crown', assetMarginalia: 'Gilded' })).find((s) => s.key === 'asset')!
				.complete,
		).toBe(true);
	});

	it('the asset step summary is the trimmed asset name', () => {
		const steps = deriveClaimSteps(baseInput({ assetText: '  Crown  ', assetMarginalia: 'Gilded' }));
		expect(steps.find((s) => s.key === 'asset')!.summary).toBe('Crown');
	});

	it('omits the marginalia step for hailing_from (no second text field)', () => {
		const steps = deriveClaimSteps(baseInput({ marginalia: null }));
		expect(steps.some((s) => s.key === 'marginalia')).toBe(false);
	});

	it('includes a marginalia step (titles or laws_rumors) with its own completion', () => {
		const steps = deriveClaimSteps(
			baseInput({ marginalia: { title: 'A title held by your main character', text: '' } }),
		);
		const step = steps.find((s) => s.key === 'marginalia')!;
		expect(step.title).toBe('A title held by your main character');
		expect(step.complete).toBe(false);

		const filled = deriveClaimSteps(
			baseInput({ marginalia: { title: 'A new Law', text: 'No taxation without song.' } }),
		);
		const filledStep = filled.find((s) => s.key === 'marginalia')!;
		expect(filledStep.complete).toBe(true);
		expect(filledStep.summary).toBe('No taxation without song.');
	});

	it('places marginalia, asset, and card steps in that order: what is claimed, then what it gives', () => {
		const steps = deriveClaimSteps(
			baseInput({
				marginalia: { title: 'A title', text: '' },
				cards: [
					{ key: 'H::K', title: 'K♥', outcome: 'make', text: '' },
					{ key: 'D::A', title: 'A♦', outcome: 'make', text: '' },
				],
			}),
		);
		expect(steps.map((s) => s.key)).toEqual(['marginalia', 'asset', 'card:H::K', 'card:D::A']);
	});

	it('a fresh (make) card step is complete only once text is entered', () => {
		const steps = deriveClaimSteps(baseInput({ cards: [{ key: 'H::K', title: 'K♥', outcome: 'make', text: '' }] }));
		expect(steps.find((s) => s.key === 'card:H::K')!.complete).toBe(false);

		const filled = deriveClaimSteps(
			baseInput({ cards: [{ key: 'H::K', title: 'K♥', outcome: 'make', text: 'My Peer' }] }),
		);
		expect(filled.find((s) => s.key === 'card:H::K')!.complete).toBe(true);
		expect(filled.find((s) => s.key === 'card:H::K')!.summary).toBe('My Peer');
	});

	it('a take card step is always pre-completed regardless of its (unused) text', () => {
		const steps = deriveClaimSteps(
			baseInput({
				cards: [{ key: 'H::K', title: 'K♥', outcome: 'take', text: '' }],
			}),
		);
		const step = steps.find((s) => s.key === 'card:H::K')!;
		expect(step.complete).toBe(true);
		expect(step.outcome).toBe('take');
	});

	it('a step that is ANY is complete with no text, and sends none', () => {
		const steps = deriveClaimSteps(
			baseInput({
				cards: [{ key: 'H::K', title: 'Nothing to take', outcome: 'any', text: 'typed before it flipped' }],
			}),
		);
		const step = steps.find((s) => s.key === 'card:H::K')!;
		expect(step.complete).toBe(true);
		expect(step.summary).toBe('');
		expect(step.outcome).toBe('any');
	});
});

describe('toggleStep', () => {
	it('pressing the open step shuts it, so its up chevron means "tap to close"', () => {
		expect(toggleStep('asset', 'asset')).toBeNull();
	});
	it('pressing a shut step opens it and shuts the one that was open', () => {
		expect(toggleStep('asset', 'card-H-3')).toBe('card-H-3');
		expect(toggleStep(null, 'asset')).toBe('asset');
	});
});

describe('a take asks for its note', () => {
	const take = (note: string, needsNote = true) =>
		deriveClaimSteps(
			baseInput({
				assetText: 'Crown',
				assetMarginalia: 'Gilded',
				cards: [{ key: 'H::K', title: "bob's Holding", outcome: 'take', text: '', needsNote, note }],
			}),
		).find((s) => s.key === 'card:H::K')!;

	it('is incomplete until the taker has written something', () => {
		expect(take('').complete).toBe(false);
		expect(take('   ').complete).toBe(false);
		expect(take('Because the pass was open').complete).toBe(true);
	});

	it('summarises as the trimmed note', () => {
		expect(take('  Because the pass was open ').summary).toBe('Because the pass was open');
	});

	it('is complete from the start when the asset has no room for a note', () => {
		expect(take('', false).complete).toBe(true);
		expect(take('', false).summary).toBe('');
	});

	it('a row that is ANY asks for nothing, whatever it holds in memory', () => {
		const any = deriveClaimSteps(
			baseInput({ cards: [{ key: 'H::K', title: 'An ANY', outcome: 'any', text: '', needsNote: true, note: '' }] }),
		).find((s) => s.key === 'card:H::K')!;
		expect(any.complete).toBe(true);
	});

	it('a make still needs its name, not a note', () => {
		const make = deriveClaimSteps(
			baseInput({ cards: [{ key: 'H::K', title: 'Your new holding', outcome: 'make', text: '', note: 'x' }] }),
		).find((s) => s.key === 'card:H::K')!;
		expect(make.complete).toBe(false);
	});
});

describe('a peer step (a heart that makes or takes)', () => {
	const peerStep = (over: Record<string, unknown>) =>
		deriveClaimSteps(
			baseInput({
				cards: [{ key: 'H::K', title: 'Your new peer', outcome: 'make', text: 'Joan', ...over }],
			}),
		).find((s) => s.key === 'card:H::K')!;

	it('a made peer needs its track, and then its marginalia', () => {
		const base = { needsTrack: true, needsPeerNote: true };
		expect(peerStep({ ...base, track: null, peerNote: 'x' }).complete).toBe(false);
		expect(peerStep({ ...base, track: 'power', peerNote: '  ' }).complete).toBe(false);
		expect(peerStep({ ...base, track: 'power', peerNote: 'Keeps the garrison' }).complete).toBe(true);
	});

	it('a made peer is still not complete with no name', () => {
		expect(peerStep({ text: ' ', needsTrack: true, needsPeerNote: true, track: 'power', peerNote: 'x' }).complete).toBe(
			false,
		);
	});

	it('a taken peer needs its track and its note, and no marginalia of its own', () => {
		const take = { outcome: 'take', text: '', needsNote: true, needsTrack: true, needsPeerNote: false };
		expect(peerStep({ ...take, note: 'why', track: null }).complete).toBe(false);
		expect(peerStep({ ...take, note: '', track: 'esteem' }).complete).toBe(false);
		expect(peerStep({ ...take, note: 'why', track: 'esteem' }).complete).toBe(true);
	});

	it('a taken peer whose asset has no room for a note still needs its track', () => {
		const take = { outcome: 'take', text: '', needsNote: false, needsTrack: true };
		expect(peerStep({ ...take, track: null }).complete).toBe(false);
		expect(peerStep({ ...take, track: 'knowledge' }).complete).toBe(true);
	});

	it('a card that gains no peer is as it was: a make needs its name only', () => {
		expect(peerStep({ track: null, peerNote: '' }).complete).toBe(true);
	});
});
