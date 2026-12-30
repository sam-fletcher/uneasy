// Plan registry — the single source of truth for "which Svelte components
// draw which plan type."
//
// A plan is drawn in two parts. Its form is what a plan row opens while
// preparing; its panel is everything after that, mostly its resolution.
// PlanPanel draws the form itself and the panel through LazyPlanPanel. Adding a
// new plan type = a PrepForm, a panel that conforms to PlanPanelProps, and one
// entry here.
//
// The forms are imported outright, so they are part of the table page and a
// tapped row draws its form with nothing left to download (it also fetches that
// one plan's panel, behind the form: ReadPanelAhead). The panels are
// `load()` thunks, so each becomes its own Vite chunk: all twelve together were
// the bulk of a 549KB (165KB gzipped) chunk that every table load paid for up
// front, in every phase. So a PrepForm should import only what its form draws:
// whatever it imports comes onto the table page with it (prepImports.test.ts).

import type { Component } from 'svelte';
import type { PlanType } from '#lib/api/index.js';
import type { PlanContext, PlanPanelProps } from './types';
import CourtiersForm from './courtiers/PrepForm.svelte';
import IntroductionsForm from './introductions/PrepForm.svelte';
import PropagandaForm from './propaganda/PrepForm.svelte';
import SeekForm from './seek/PrepForm.svelte';
import RumorsForm from './rumors/PrepForm.svelte';
import HistoriesForm from './histories/PrepForm.svelte';
import DecreeForm from './decree/PrepForm.svelte';
import DuelForm from './duel/PrepForm.svelte';
import FestivityForm from './festivity/PrepForm.svelte';
import DemandForm from './demand/PrepForm.svelte';
import WarForm from './war/PrepForm.svelte';
import LiaiseForm from './liaise/PrepForm.svelte';
import { noStepLabel, type StepLabelFn } from '#lib/plans/stepLabel.js';
import { chronicleHistoriesStepLabel } from '#lib/plans/stepLabels/chronicle_histories.js';
import { clandestinelyLiaiseStepLabel } from '#lib/plans/stepLabels/clandestinely_liaise.js';
import { exchangeCourtiersStepLabel } from '#lib/plans/stepLabels/exchange_courtiers.js';
import { hostFestivityStepLabel } from '#lib/plans/stepLabels/host_festivity.js';
import { makeDemandsStepLabel } from '#lib/plans/stepLabels/make_demands.js';
import { makeIntroductionsStepLabel } from '#lib/plans/stepLabels/make_introductions.js';
import { proposeDecreeStepLabel } from '#lib/plans/stepLabels/propose_decree.js';
import { proposeDuelStepLabel } from '#lib/plans/stepLabels/propose_duel.js';
import { seekAnswersStepLabel } from '#lib/plans/stepLabels/seek_answers.js';
import { spreadPropagandaStepLabel } from '#lib/plans/stepLabels/spread_propaganda.js';
import { spreadRumorsStepLabel } from '#lib/plans/stepLabels/spread_rumors.js';

export interface PlanRegistryEntry {
	/** The form a plan row opens while preparing. */
	prepForm: Component<{ ctx: PlanContext }>;
	/** Dynamic import of the panel. Vite statically analyses these literals to
	 *  emit one chunk per panel, so the specifier must stay inline — hoisting
	 *  it into a variable would defeat the split. */
	load: () => Promise<Component<PlanPanelProps>>;
	/** What the plan calls the step it is on, for the open step's heading
	 *  ("Your move"). Pure and eager, unlike `load`: the heading must be right
	 *  before the panel's chunk has arrived, and the page reads it with no panel
	 *  mounted (lib/table/waitingOn.ts). Required, so a thirteenth plan can't forget it. */
	stepLabel: StepLabelFn;
}

const C = (m: { default: unknown }) => m.default as Component<PlanPanelProps>;

export const REGISTRY: Record<PlanType, PlanRegistryEntry> = {
	exchange_courtiers: {
		prepForm: CourtiersForm,
		load: () => import('./ExchangeCourtiersPanel.svelte').then(C),
		stepLabel: exchangeCourtiersStepLabel,
	},
	make_introductions: {
		prepForm: IntroductionsForm,
		load: () => import('./MakeIntroductionsPanel.svelte').then(C),
		stepLabel: makeIntroductionsStepLabel,
	},
	spread_propaganda: {
		prepForm: PropagandaForm,
		load: () => import('./SpreadPropagandaPanel.svelte').then(C),
		stepLabel: spreadPropagandaStepLabel,
	},
	seek_answers: {
		prepForm: SeekForm,
		load: () => import('./SeekAnswersPanel.svelte').then(C),
		stepLabel: seekAnswersStepLabel,
	},
	spread_rumors: {
		prepForm: RumorsForm,
		load: () => import('./SpreadRumorsPanel.svelte').then(C),
		stepLabel: spreadRumorsStepLabel,
	},
	chronicle_histories: {
		prepForm: HistoriesForm,
		load: () => import('./ChronicleHistoriesPanel.svelte').then(C),
		stepLabel: chronicleHistoriesStepLabel,
	},
	propose_decree: {
		prepForm: DecreeForm,
		load: () => import('./ProposeDecreePanel.svelte').then(C),
		stepLabel: proposeDecreeStepLabel,
	},
	propose_duel: {
		prepForm: DuelForm,
		load: () => import('./ProposeDuelPanel.svelte').then(C),
		stepLabel: proposeDuelStepLabel,
	},
	host_festivity: {
		prepForm: FestivityForm,
		load: () => import('./HostFestivityPanel.svelte').then(C),
		stepLabel: hostFestivityStepLabel,
	},
	make_demands: {
		prepForm: DemandForm,
		load: () => import('./MakeDemandsPanel.svelte').then(C),
		stepLabel: makeDemandsStepLabel,
	},

	// Make War and Clandestinely Liaise's simultaneous-reveal phase is
	// driven by the row_state kind 'await_delay_reveal'; MainEventView
	// renders the appropriate panel directly in the play area for every
	// player. Outside the delay reveal these plans take the standard
	// prep/resolve paths. Make War's post-placement "war drawer" view is
	// also rendered from MainEventView, not via the registry. Make War has no step
	// of its own to name (the delay vote, a cost of battle and a surrender claim are
	// all the server's own row-state kinds), hence noStepLabel.
	make_war: { prepForm: WarForm, load: () => import('./MakeWarPanel.svelte').then(C), stepLabel: noStepLabel },
	clandestinely_liaise: {
		prepForm: LiaiseForm,
		load: () => import('./ClandestinelyLiaisePanel.svelte').then(C),
		stepLabel: clandestinelyLiaiseStepLabel,
	},
};

const loaded = new Map<PlanType, Component<PlanPanelProps>>();

/** A panel's component once its chunk has been fetched, else undefined. A panel mounted after that draws in
 *  its first frame: `load()` on a chunk already in hand still answers a task later, and that frame showed
 *  "Loading…" in the panel's place. */
export function loadedPanel(type: PlanType): Component<PlanPanelProps> | undefined {
	return loaded.get(type);
}

/** Fetches a panel's chunk and remembers it (see `loadedPanel`). The table page asks for one ahead of
 *  the hand-off that will show it. */
export async function loadPanel(type: PlanType): Promise<Component<PlanPanelProps>> {
	const panel = await REGISTRY[type].load();
	loaded.set(type, panel);
	return panel;
}
