import { apiFetch } from './client';
import { canCast } from './tableBehind';
import type {
	Plan,
	PlanType,
	PlanDetail,
	PlanToken,
	PlanEligibilityResponse,
	DiceRoll,
	DiceRollDie,
	Asset,
} from './types';

export function listPlans(gameID: string | number): Promise<{ plans: Plan[] }> {
	return apiFetch(`/tables/${gameID}/plans`);
}

/**
 * Plan tokens placed in the game — one per (plan_type, player). Drives the
 * prep-grid pips that show which players hold a token on each plan's shield.
 * Visible to every viewer, so the colour info is available in read-only mode.
 */
export function listPlanTokens(gameID: string | number): Promise<{ tokens: PlanToken[] }> {
	return apiFetch(`/tables/${gameID}/plan-tokens`);
}

/** Which plans the focus player can prepare (whoever asks), with a rank mark
 *  on each and the projected board. */
export function getPlanEligibility(gameID: string | number): Promise<PlanEligibilityResponse> {
	return apiFetch(`/tables/${gameID}/plan-eligibility`);
}

/** Prepare a plan (focus player only). */
export function preparePlan(
	gameID: string | number,
	params: {
		plan_type: PlanType;
		target_player_id?: number | null;
		target_asset_id?: number | null;
		target_plan_id?: number | null;
		peer_count?: number;
		enemy_player_ids?: number[];
		duel_type?: 'arms' | 'wits';
		/** Clandestinely Liaise: the preparer's & partner's meeting peers. */
		preparer_peer_id?: number | null;
		partner_peer_id?: number | null;
		preparation_notes?: string | null;
		/** Spread Rumors: when set, keep the rumor secret by storing its text as
		 *  a hidden Secret on this (own) asset instead of the public plan note. */
		secret_asset_id?: number | null;
	},
): Promise<{ plan: Plan }> {
	return apiFetch(`/tables/${gameID}/prepare-plan`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}

/** Get full plan details including computed difficulty and resolution state. */
export function getPlan(planID: number): Promise<PlanDetail> {
	return apiFetch(`/plans/${planID}`);
}

/**
 * Exchange Courtiers fair trade step.
 *
 * - Target player offers a peer:  { action: 'offer', offered_asset_id: X }
 * - Preparer accepts the offer:   { action: 'accept', offered_asset_id: X }
 * - Preparer declines (roll):     { action: 'decline', offered_asset_id: X }
 *
 * On accept and decline `offered_asset_id` is the offer the page showed: the server refuses
 * (409) if the target has changed it since. Omitted when no offer was made.
 */
export function fairTrade(
	planID: number,
	body: { action: 'offer'; offered_asset_id: number } | { action: 'accept' | 'decline'; offered_asset_id?: number },
): Promise<{ plan_id: number; roll?: DiceRoll; result?: string }> {
	return canCast(
		apiFetch(`/plans/${planID}/fair-trade`, {
			method: 'POST',
			body: JSON.stringify(body),
		}),
	);
}

/**
 * One aim a plan could take now (handler/plan_reaim.go ReAimOption). Exactly the
 * fields the plan type aims with are non-null: Exchange Courtiers a player and
 * one of their peers, Spread Rumors an asset, Make Demands a plan. The server
 * accepts a re-aim only if it equals one of these, so a choice is sent back
 * verbatim.
 */
export interface ReAimOption {
	target_player_id: number | null;
	target_asset_id: number | null;
	target_plan_id: number | null;
}

/** GET /plans/:id/reaim — whether a re-aim is owed, why, and what the preparer may pick. */
export interface ReAimInfo {
	owed: boolean;
	reason: string;
	options: ReAimOption[];
}

export function getReAim(planID: number): Promise<ReAimInfo> {
	return apiFetch(`/plans/${planID}/reaim`);
}

/**
 * Choose a new target for a plan whose original one is gone (preparer only). The
 * server retargets the plan and resumes it as if it had just begun resolving, so
 * a plan that rolls returns its new roll.
 */
export function reAimPlan(planID: number, option: ReAimOption): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/reaim`, {
			method: 'POST',
			body: JSON.stringify(option),
		}),
	);
}

/** Record make/mar option choices after the dice roll resolves. */
export function makeChoice(
	planID: number,
	result: 'make' | 'mar',
	choices: string[],
): Promise<{ plan_id: number; result: string; choices: string[] }> {
	return apiFetch(`/plans/${planID}/make-choice`, {
		method: 'POST',
		body: JSON.stringify({ result, choices }),
	});
}

/** Mark the plan as resolved (after choices applied). */
export function completePlan(planID: number): Promise<{
	plan_id: number;
	result: 'make' | 'mar';
}> {
	return apiFetch(`/plans/${planID}/complete`, { method: 'POST' });
}

/**
 * Exchange Courtiers — messy break.
 * Called by the TARGET player after a make + "messy" outcome to tear a
 * marginalia on any asset. Must be called before CompletePlan is allowed.
 *
 * @param marginaliaID  The DB id of the marginalia to tear.
 */
export function messyBreak(
	planID: number,
	marginaliaID: number,
): Promise<{
	plan_id: number;
	marginalia_id: number;
	asset_id: number;
}> {
	return apiFetch(`/plans/${planID}/messy-break`, {
		method: 'POST',
		body: JSON.stringify({ marginalia_id: marginaliaID }),
	});
}

/**
 * Exchange Courtiers mar — riposte: the preparer goes first, either breaking
 * one of their own peers (passing a marginaliaID) or skipping the break
 * (passing null), before the target claims the surrendered peer.
 */
export function ecRiposteBreak(planID: number, marginaliaID: number | null): Promise<PlanEcho> {
	const body = marginaliaID == null ? { action: 'skip' } : { marginalia_id: marginaliaID };
	return apiFetch(`/plans/${planID}/riposte-break`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

/**
 * Make Introductions — the arrival form. Materializes one draft into the plan
 * recipient's retinue with the marginalia the make step owes ("add marginalia
 * to each").
 */
export function introductionsArrival(
	planID: number,
	params: { draft_id: string; name: string; marginalia: string },
): Promise<{ plan_id: number; draft_id: string; asset_id: number }> {
	return apiFetch(`/plans/${planID}/introductions-arrival`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}

/**
 * Make Introductions — the pre-roll naming step: every peer at once, one name each
 * (peer_count of them). Records them as drafts (names only, as printed: nobody joins a
 * retinue until they arrive) and creates the dice roll, in one move.
 */
export function finalizeIntroductionsPeers(
	planID: number,
	names: string[],
): Promise<{
	plan_id: number;
	roll: DiceRoll;
}> {
	return canCast(
		apiFetch(`/plans/${planID}/finalize-peers`, {
			method: 'POST',
			body: JSON.stringify({ names }),
		}),
	);
}

/**
 * Make Introductions mar — resolve one introduced peer. outcome is
 * other_retinue | broken_arrival | delayed | broken_journey. other_retinue and
 * broken_arrival need targetPlayerID; broken_journey needs both texts (the
 * peer's own marginalia and the mark the journey left, which arrives torn).
 */
export function introductionsMar(
	planID: number,
	params: {
		draft_id: string;
		outcome: string;
		target_player_id?: number;
		text?: string;
		journey_text?: string;
	},
): Promise<{ plan_id: number; resolved: number; peer_count: number }> {
	return apiFetch(`/plans/${planID}/introductions-mar`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}

/**
 * Make Introductions mar — the assigned player writes a newcomer's marginalia,
 * which is also what brings them into a retinue (broken_arrival: the plan
 * recipient's; other_retinue: the writer's own).
 */
export function introductionsMarginalia(
	planID: number,
	draftID: string,
	text: string,
): Promise<{ plan_id: number; draft_id: string; asset_id: number }> {
	return apiFetch(`/plans/${planID}/introductions-marginalia`, {
		method: 'POST',
		body: JSON.stringify({ draft_id: draftID, text }),
	});
}

// ── Plans (Phase 3 — Tier 1) ─────────────────────────────────────────────────
//
// Thin wrappers, one per endpoint in PHASE3_SPEC.md §New Endpoints — Tier 1.
// Response shapes are loose (plan_id + occasional extras) because backends
// mostly echo the plan and rely on WS for detailed state.

type PlanEcho = { plan_id: number } & Record<string, unknown>;

/**
 * Seek Answers — the pre-roll narration step: the preparer restates their
 * research methods and describes one thing they've learned so far, in two fields.
 * The server posts both as the preparer's scene post, records what was learned as
 * a truth, and casts the dice.
 */
export function castSeekAnswersRoll(
	planID: number,
	research: string,
	learned: string,
): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/seek-cast-roll`, {
			method: 'POST',
			body: JSON.stringify({ research, learned }),
		}),
	);
}

/**
 * Make Demands — the demand's own narration, before its roll: why the demander's
 * character wants control of the plan and what they are doing to take it. The server
 * posts it as the demander's scene post and only then opens the roll.
 */
export function narrateDemand(planID: number, narration: string): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/demand-narrate`, {
			method: 'POST',
			body: JSON.stringify({ narration }),
		}),
	);
}

/**
 * Spread Propaganda — the top interferer declines to answer with propaganda of
 * their own. Logged; the counter-propaganda plan closes without a roll.
 */
export function declineCounterPropaganda(planID: number): Promise<{ plan_id: number }> {
	return apiFetch(`/plans/${planID}/sp-decline-counter`, { method: 'POST' });
}

/**
 * Spread Propaganda — the pre-roll: summarise the message and how it is being
 * spread. The server posts the text for the table and only then opens the roll.
 */
export function castSpreadPropagandaRoll(
	planID: number,
	narration: string,
): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/sp-cast-roll`, {
			method: 'POST',
			body: JSON.stringify({ narration }),
		}),
	);
}

/**
 * Spread Rumors — the pre-roll: state the rumor and explain how it is spreading.
 * The stated rumor is the committed one (the prep note was a draft), and stating
 * it is what makes a secret rumor public. Posted for the table before the roll opens.
 */
export function castSpreadRumorsRoll(
	planID: number,
	rumor: string,
	how: string,
): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/sr-cast-roll`, {
			method: 'POST',
			body: JSON.stringify({ rumor, how }),
		}),
	);
}

/**
 * Spread Rumors mar — the target asset's owner describes the rumor that spreads
 * about the preparer instead. Gates the option step server-side.
 */
export function writeCounterRumor(planID: number, text: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/sr-counter-rumor`, {
		method: 'POST',
		body: JSON.stringify({ text }),
	});
}

/** Seek Answers — break a marginalia on a target resource asset. */
export function breakResource(planID: number, assetID: number, marginaliaID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/break-resource`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID, marginalia_id: marginaliaID }),
	});
}

/** What a move with a `step` answers: `done`, the count after it (lib/plans/unansweredMove). */
type Counted = PlanEcho & { done: number };

/** Seek Answers — grant the preparer visibility into a secret-bearing asset. */
export function revealSecret(planID: number, assetID: number, step: number): Promise<Counted> {
	return apiFetch(`/plans/${planID}/reveal-secret`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID, step }),
	});
}

/**
 * Seek Answers — forfeit a depletable step's remaining picks as a no-op when no
 * valid target remains (every breakable resource gone, no unread secret-bearing
 * asset, or no eligible own resource for the mar penalty). The server re-verifies
 * that no target exists before discharging, so the plan can complete instead of
 * wedging on a pick that can never be satisfied.
 */
export function forfeitSeekStep(
	planID: number,
	step: 'break_resource' | 'reveal_secret' | 'mar_penalty',
): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/seek-forfeit-step`, {
		method: 'POST',
		body: JSON.stringify({ step }),
	});
}

/** Seek Answers — declare a truth (logged); make-list "declare something true". */
export function declareTruth(planID: number, text: string, step: number): Promise<Counted> {
	return apiFetch(`/plans/${planID}/declare-truth`, {
		method: 'POST',
		body: JSON.stringify({ text, step }),
	});
}

/** Where a question or its answer was written: `step` is the questions answered by then, and `vetoed`
 *  whether a veto was showing. */
export interface AskedAt {
	step: number;
	vetoed: boolean;
}

/** Seek Answers — ask a player a question, awaiting their answer (or veto). */
export function askQuestion(planID: number, targetID: number, question: string, at: AskedAt): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/ask-question`, {
		method: 'POST',
		body: JSON.stringify({ target_id: targetID, question, ...at }),
	});
}

/** Seek Answers — the target vetoes the open question (one-time, if they outrank). */
export function vetoQuestion(planID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/veto-question`, { method: 'POST' });
}

/** Seek Answers — the target answers the open question (logged). */
export function answerQuestion(planID: number, answer: string, at: AskedAt): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/answer-question`, {
		method: 'POST',
		body: JSON.stringify({ answer, ...at }),
	});
}

/**
 * Spread Rumors — forfeit a depletable step's remaining picks as a no-op when no
 * valid target remains (the target asset out of intact marginalia, or no own
 * asset to hide the source under). The server re-verifies no target exists, so
 * the plan can complete instead of wedging on a pick it can't satisfy.
 */
export function forfeitSpreadRumorsStep(planID: number, step: 'break_target' | 'hide_source'): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/sr-forfeit-step`, {
		method: 'POST',
		body: JSON.stringify({ step }),
	});
}

/**
 * Spread Rumors — break a marginalia.
 *
 * On make (preparer) the marginalia must belong to the plan's target asset
 * and `assetID` may be omitted. On mar (target-asset owner) `assetID` is
 * required and must be one of the preparer's assets.
 */
export function breakTarget(planID: number, marginaliaID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/break-target`, {
		method: 'POST',
		body: JSON.stringify({ marginalia_id: marginaliaID }),
	});
}

/**
 * Spread Rumors — request the victim's consent to take asset(s).
 *
 * Submits the aggressor's full picks plus the specific assets they want to
 * take (one per `take_asset` pick). Nothing is committed until the victim
 * responds via {@link respondTakeConsent}. The assets must belong to the
 * victim: the target-asset owner on make, the preparer on mar. If the victim
 * is the aggressor themselves the server commits immediately (no gate).
 */
export function requestTakeConsent(
	planID: number,
	result: 'make' | 'mar',
	choices: string[],
	takeAssetIDs: number[],
): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/request-take-consent`, {
		method: 'POST',
		body: JSON.stringify({ choices, result, take_asset_ids: takeAssetIDs }),
	});
}

/**
 * Spread Rumors — the victim agrees or disagrees to an open take-asset request.
 * On agree the choices are committed and the assets transfer; on disagree
 * nothing happens and the aggressor returns to the option picker.
 *
 * assetIDs are the assets the request showed: the server refuses either answer to
 * a request that has since been replaced (412).
 */
export function respondTakeConsent(planID: number, agree: boolean, assetIDs: number[]): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/respond-take-consent`, {
		method: 'POST',
		body: JSON.stringify({ agree, asset_ids: assetIDs }),
	});
}

/**
 * Spread Rumors — hide the rumor source behind a secret-bearing asset. The
 * secret text is auto-derived from the rumor server-side; secretText is an
 * optional override.
 */
export function hideSource(planID: number, secretAssetID: number, secretText: string, step: number): Promise<Counted> {
	return apiFetch(`/plans/${planID}/hide-source`, {
		method: 'POST',
		body: JSON.stringify({ secret_asset_id: secretAssetID, secret_text: secretText, step }),
	});
}

/**
 * Spread Propaganda mar (a) — the preparer hands one of their own peers to
 * another player. Called by the preparer after choosing the "give_peer" mar
 * option; completion is blocked until it succeeds.
 */
export function spGivePeer(planID: number, peerAssetID: number, toPlayerID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/give-peer`, {
		method: 'POST',
		body: JSON.stringify({ peer_asset_id: peerAssetID, to_player_id: toPlayerID }),
	});
}

/**
 * Spread Propaganda mar (c) — "break yourself." The preparer breaks one of
 * their own assets: pass the marginalia to tear, or null for a blank asset
 * (the break destroys it outright). Completion is blocked until it succeeds.
 */
export function spBreakSelf(planID: number, assetID: number, marginaliaID: number | null): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/break-self`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID, marginalia_id: marginaliaID ?? 0 }),
	});
}

/**
 * Spread Propaganda — forfeit a depletable mar step's remaining picks as a
 * no-op when no valid target remains (no peer left to give, nothing of the
 * preparer's left to break). The server re-verifies that no target exists
 * before discharging, so the row can complete instead of wedging on a pick
 * that can never be satisfied.
 */
export function forfeitSpreadPropagandaStep(planID: number, step: 'give_peer' | 'break_self'): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/sp-forfeit-step`, {
		method: 'POST',
		body: JSON.stringify({ step }),
	});
}

/**
 * Chronicle Histories — the preparer sets the scene in one shot: invoke the
 * chosen artifacts (all at once, so difficulty is final), post the scene
 * narration, and cast the dice.
 */
export function castChronicleRoll(
	planID: number,
	artifactIDs: number[],
	scene?: string,
): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/cast-roll`, {
			method: 'POST',
			body: JSON.stringify({ artifact_ids: artifactIDs, scene: scene ?? '' }),
		}),
	);
}

/**
 * Chronicle Histories — submit one make option (of `result`-many), one at a
 * time, with optional narration folded into the action-log entry. `assetID` is
 * required for break_artifact / invoke_another; `marginaliaID` is additionally
 * required for break_artifact (the break is applied atomically server-side).
 * `step` is how many choices the page had seen when this one was first sent: a second
 * copy of a choice that landed is answered, not spent again.
 */
export function makeStep(
	planID: number,
	option: string,
	opts?: { narration?: string; assetID?: number | null; marginaliaID?: number | null; step?: number },
): Promise<PlanEcho & { choices_done: number }> {
	return apiFetch(`/plans/${planID}/make-step`, {
		method: 'POST',
		body: JSON.stringify({
			option,
			narration: opts?.narration ?? '',
			asset_id: opts?.assetID ?? null,
			marginalia_id: opts?.marginaliaID ?? null,
			step: opts?.step ?? null,
		}),
	});
}

/**
 * Chronicle Histories — a player submits their one mar choice.
 * `assetID` is required for break_artifact / invoke_another; `marginaliaID`
 * is additionally required for break_artifact (the break is applied atomically
 * server-side, with auto-destroy on the artifact's last marginalia).
 */
export function marChoice(planID: number, choice: string, assetID?: number, marginaliaID?: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/mar-choice`, {
		method: 'POST',
		body: JSON.stringify({
			choice,
			asset_id: assetID ?? null,
			marginalia_id: marginaliaID ?? null,
		}),
	});
}

// ── Plans (Phase 3 — Tier 2) ─────────────────────────────────────────────────

/** Propose Decree — the preparer finalizes the decree's text and opens the debate. */
export function startDebate(planID: number, text: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/start-debate`, {
		method: 'POST',
		body: JSON.stringify({ text }),
	});
}

/** Propose Decree — join the council by leveraging exactly one asset (more can
 *  be leveraged once the roll is open). */
export function joinCouncil(planID: number, assetIDs: number[]): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/join-council`, {
		method: 'POST',
		body: JSON.stringify({ asset_ids: assetIDs }),
	});
}

/** Propose Decree — an eligible player declines to join the council. */
export function declineCouncil(planID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/decline-council`, { method: 'POST' });
}

/** Propose Decree — the current signatory closes the council and triggers the roll. */
export function callRoll(planID: number): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(apiFetch(`/plans/${planID}/call-roll`, { method: 'POST' }));
}

/**
 * Spread Propaganda — on a made plan the preparer authors the societal-shift
 * artifact: it is created under `name` with its one required marginalia in a
 * single transaction (no placeholder). Preparer-gated and required —
 * completion is blocked until it exists.
 */
export function createArtifact(
	planID: number,
	narration: string,
	name: string,
	marginalia: string[],
): Promise<{ plan_id: number; asset: Asset }> {
	return apiFetch(`/plans/${planID}/create-artifact`, {
		method: 'POST',
		body: JSON.stringify({ narration, name, marginalia }),
	});
}

/**
 * Propose Decree — on a mar, the current council amender rewrites the full law
 * body (lowest power first). `text` replaces the law's text; the next amender
 * works from that output.
 */
export function amendDecree(planID: number, text: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/amend-decree`, {
		method: 'POST',
		body: JSON.stringify({ text }),
	});
}

/**
 * Propose Decree — on a mar, the current amender declines to change the law
 * ("amend at will"), advancing the chain to the next member without editing
 * the text.
 */
export function skipAmend(planID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/skip-amend`, { method: 'POST' });
}

/**
 * Propose Decree — the signatory places their addendum: an "and"/"but"
 * connector plus free text. Both are required: the book puts the law in force
 * "after the signatory adds an addendum" (p.47), and the server refuses a blank.
 */
export function setAddendum(planID: number, addendum: string, connector: 'and' | 'but'): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/set-addendum`, {
		method: 'POST',
		body: JSON.stringify({ addendum, connector }),
	});
}

/**
 * Propose Decree — the preparer enacts the passed decree (the terminal action):
 * writes the law and, on a make, creates the resource asset under `resourceName`
 * with its one required marginalia in the same call. The plan auto-resolves, so
 * no separate complete is needed. `resourceName`/`resourceMarginalia` are
 * required on a make and ignored on a mar.
 */
export function enactLaw(
	planID: number,
	resourceName?: string,
	resourceMarginalia?: string[],
): Promise<{ plan_id: number; law_id: number | null; resolved: boolean }> {
	return apiFetch(`/plans/${planID}/enact-law`, {
		method: 'POST',
		body: JSON.stringify({
			resource_name: resourceName ?? '',
			resource_marginalia: resourceMarginalia ?? [],
		}),
	});
}

/** Clandestinely Liaise — focus player advances to the next phase. */
export function advanceLiaise(planID: number): Promise<{ plan_id: number; phase: string }> {
	return apiFetch(`/plans/${planID}/advance-liaise`, { method: 'POST' });
}

/**
 * Clandestinely Liaise (phase 2) — commit a secret-bearing asset and write the
 * meeting on its underside. `text` is the secret itself: it goes to the server in
 * this request and nowhere else, never into a live draft, because a draft is
 * relayed to every player as it is typed.
 */
export function keepSecret(planID: number, assetID: number, text: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/keep-secret`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID, text }),
	});
}

/**
 * Clandestinely Liaise (phase 3) — submit a "Things We Share" choice. Every
 * option targets the PARTNER's asset (`target_asset_id`). `break_peer` also
 * requires `target_marginalia_id` (the breaker picks which marginalia to tear;
 * the break applies atomically server-side with auto-destroy on the last one).
 */
export function shareChoice(
	planID: number,
	body: {
		choice: string;
		target_asset_id?: number | null;
		target_marginalia_id?: number | null;
		update_text?: string;
	},
): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/share-choice`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

export interface BankedDie {
	id: number;
	game_id: number;
	player_id: number;
	source: string;
	created_at: string;
	used_at: string | null;
	used_roll_id: number | null;
}

/** List the calling player's unspent banked dice in this game. */
export function listBankedDice(gameID: string | number): Promise<{ dice: BankedDie[] }> {
	return apiFetch(`/tables/${gameID}/banked-dice`);
}

/** Spend a banked die on this roll. Direction follows the player's intent. */
export function useBankedDie(
	rollID: number,
	bankedDieID: number,
): Promise<{ die: DiceRollDie; banked_die_id: number }> {
	return apiFetch(`/rolls/${rollID}/use-banked-die`, {
		method: 'POST',
		body: JSON.stringify({ banked_die_id: bankedDieID }),
	});
}

// ── Simultaneous reveals (shared) ────────────────────────────────────────────

export type RevealType = 'make_war_delay' | 'liaise_delay' | 'liaise_redelay';

export interface SimultaneousRevealEntry {
	player_id: number;
	/** Null until the reveal completes; then populated for every participant. */
	face: number | null;
	revealed_at: string | null;
}

export interface SimultaneousReveal {
	id: number;
	game_id: number;
	plan_id: number | null;
	reveal_type: RevealType;
	is_complete: boolean;
	result_delay: number | null;
	entries: SimultaneousRevealEntry[];
}

/** Submit a die face to a delay vote. The liaison's redelay has its own route (submitRedelay). */
export function submitReveal(revealID: number, face: number): Promise<{ reveal_id: number; is_complete: boolean }> {
	return apiFetch(`/reveals/${revealID}/submit`, {
		method: 'POST',
		body: JSON.stringify({ face }),
	});
}

/** Submit a die face (0 parts ways) to the liaison's "When will I see you again?". `seat` is which of the
 *  caller's seats it fills, said by one who holds both, so a face sent again can't fill the other. */
export function submitRedelay(
	planID: number,
	face: number,
	seat?: number,
): Promise<{ plan_id: number; player_id: number; face: number }> {
	return apiFetch(`/plans/${planID}/redelay-reveal`, {
		method: 'POST',
		body: JSON.stringify({ face, seat }),
	});
}

/** Fetch reveal state. Faces stay hidden until every participant has submitted. */
export function getReveal(revealID: number): Promise<SimultaneousReveal> {
	return apiFetch(`/reveals/${revealID}`);
}

// ── Plans (Phase 3 — Tier 3) ─────────────────────────────────────────────────

// Propose Duel.

/** A staked asset as seen by a caller. `hidden_die` is null for stakes the
 * caller doesn't own unless the stake has already been resolved in a bout. */
export interface DuelStake {
	id: number;
	plan_id: number;
	player_id: number;
	asset_id: number;
	is_resolved: boolean;
	is_winner: boolean | null;
	hidden_die: number | null;
}

export interface DuelBout {
	id: number;
	plan_id: number;
	bout_number: number;
	declarer_id: number;
	declarer_stake_id: number;
	responder_id: number;
	responder_stake_id: number | null;
	declaration: 'high' | 'low' | null;
	declarer_die: number | null;
	responder_die: number | null;
	winner_id: number | null;
	is_match: boolean;
	created_at: string;
	resolved_at: string | null;
}

export interface DuelStateResponse {
	plan_id: number;
	stakes: DuelStake[];
	bouts: DuelBout[];
}

/** Propose Duel — current stakes + bout history visible to the caller. */
export function getDuelState(planID: number): Promise<DuelStateResponse> {
	return apiFetch(`/plans/${planID}/duel-state`);
}

/** Propose Duel — elect a peer as champion. Pass null to fight yourself. */
export function electChampion(planID: number, assetID: number | null): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/elect-champion`, {
		method: 'POST',
		body: JSON.stringify({ asset_id: assetID }),
	});
}

/** Propose Duel — commit which assets to stake (count = asset_ids.length, max
 * 1+esteem status). A single combined step: the count and the specific assets
 * are submitted together and stay hidden from the opponent until both commit.
 * Response includes the caller's newly created stakes (with hidden dice). */
export function selectStakes(
	planID: number,
	assetIDs: number[],
): Promise<{ plan_id: number; staked: number; stakes: DuelStake[] }> {
	return apiFetch(`/plans/${planID}/select-stakes`, {
		method: 'POST',
		body: JSON.stringify({ asset_ids: assetIDs }),
	});
}

/** Propose Duel — declarer picks a stake and declares high or low. */
export function boutDeclare(planID: number, stakeID: number, declaration: 'high' | 'low'): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/bout-declare`, {
		method: 'POST',
		body: JSON.stringify({ stake_id: stakeID, declaration }),
	});
}

/** Propose Duel — responder picks their stake; server resolves the bout. */
export function boutRespond(planID: number, stakeID: number): Promise<PlanEcho> {
	return canCast(
		apiFetch(`/plans/${planID}/bout-respond`, {
			method: 'POST',
			body: JSON.stringify({ stake_id: stakeID }),
		}),
	);
}

// Host Festivity. Every player at the table attends as a guest by default —
// there is no join step.

/** Host Festivity — guest commits to rolling or opts out. */
export function guestRoll(planID: number, action: 'roll' | 'opt_out'): Promise<{ plan_id: number; roll?: DiceRoll }> {
	return canCast(
		apiFetch(`/plans/${planID}/guest-roll`, {
			method: 'POST',
			body: JSON.stringify({ action }),
		}),
	);
}

/** Host Festivity — guest submits their make/mar choice after rolling. */
export function guestChoice(planID: number, body: { choice: string } & Record<string, unknown>): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/guest-choice`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

/** Host Festivity — host spends one of their earned extra makes (their spoils).
 *  A `challenge_duel` also carries `target_player_id`, `duel_type` and `preparation_notes` (the place). */
export function hostChoice(
	planID: number,
	body: { choice: string } & Record<string, unknown>,
): Promise<{ plan_id: number; choice: string; makes_remaining: number; done: number }> {
	return apiFetch(`/plans/${planID}/host-choice`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

/** Host Festivity — host winds the event down (gated server-side). */
export function endFestivity(planID: number): Promise<{ plan_id: number; result: string }> {
	return apiFetch(`/plans/${planID}/end-event`, { method: 'POST' });
}

/** Host Festivity — challenge a guest to a duel; spawns a Propose Duel plan. The
 *  challenger names the duel's type (arms or wits) and its place, as Propose Duel does. */
export function challengeDuel(
	planID: number,
	targetPlayerID: number,
	duelType: 'arms' | 'wits',
	place: string,
): Promise<{
	plan_id: number;
	duel_plan_id?: number;
	challenger_id?: number;
	target_id?: number;
	must_accept?: boolean;
}> {
	return apiFetch(`/plans/${planID}/challenge-duel`, {
		method: 'POST',
		body: JSON.stringify({ target_player_id: targetPlayerID, duel_type: duelType, preparation_notes: place }),
	});
}

/** Host Festivity — challenged guest accepts or declines the duel. */
export function respondChallenge(
	planID: number,
	accept: boolean,
	challengerID: number,
): Promise<{ plan_id: number; accepted: boolean; duel_plan_id?: number }> {
	return apiFetch(`/plans/${planID}/respond-challenge`, {
		method: 'POST',
		body: JSON.stringify({ accept, challenger_id: challengerID }),
	});
}

/** Host Festivity — a guest with an unspent IOU insists the host take a mar. The
 *  guest names no option: the host chooses which (see resolveHostMar). */
export function insistHostMar(planID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/insist-host-mar`, { method: 'POST' });
}

/** Host Festivity — the host answers a guest's insistence: `insister_id` names
 *  whose, `mar_option` is the mar the host chose, plus whatever it needs (rumor
 *  text, the peer that falls out, the marginalia to tear). */
export function resolveHostMar(
	planID: number,
	body: {
		mar_option: string;
		insister_id: number;
		rumor_text?: string;
		marginalia_id?: number;
		asset_id?: number;
	},
): Promise<{ plan_id: number; unchosen_host_mars: number[] }> {
	return apiFetch(`/plans/${planID}/resolve-host-mar`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

// Make War.

export interface WarParticipantInfo {
	player_id: number;
	side: 1 | 2;
	joined_at_row: number;
	surrendered_at_row: number | null;
}

export interface WarBattleCostInfo {
	id: number;
	row_number: number;
	payer_id: number;
	opponent_id: number;
	choice: string;
	asset_id_1: number | null;
	asset_id_2: number | null;
	surrendered: boolean;
	is_entry: boolean;
}

export interface WarOutstandingCost {
	payer_id: number;
	opponent_id: number;
}

export interface WarPeaceVote {
	player_id: number;
	accepted: boolean;
}

export interface WarPeaceProposalInfo {
	id: number;
	proposer_id: number;
	terms: string;
	status: 'open' | 'accepted' | 'rejected';
	votes: WarPeaceVote[];
	awaiting: number[];
}

export interface WarSurrenderClaimInfo {
	id: number;
	surrendered_id: number;
	claimant_id: number;
}

export interface WarStateResponse {
	war_id: number;
	origin_plan_id: number;
	status: 'active' | 'ended';
	started_at_row: number;
	ended_at_row: number | null;
	end_reason: string | null;
	current_row: number;
	participants: WarParticipantInfo[];
	battle_costs: WarBattleCostInfo[];
	/** Reverse-power-ordered (payer, opponent) pairs still owed *this* row. */
	outstanding_costs: WarOutstandingCost[];
	/** An older war still owes its cost of battle this row, so this one waits: nobody
	 *  in it is owed a payment or may propose peace yet. */
	waits_on_older_war: boolean;
	open_proposal: WarPeaceProposalInfo | null;
	/** Who can't offer peace in this war again this row: refused, or withdrew. */
	peace_barred: number[];
	open_claims: WarSurrenderClaimInfo[];
	/** A player outside the war can join it now: its cost of battle is being paid
	 *  this row, an open peace proposal included, and no older war still owes its
	 *  own. The server refuses otherwise. */
	join_open: boolean;
	/** Players outside the war who own fewer assets than a side has opponents, so the
	 *  server refuses that join whatever they pay; `reason` is that refusal. */
	short_to_join: { player_id: number; side: 1 | 2; reason: string }[];
	/** The row whose cost of battle can next be joined, or null when the record has
	 *  none left. */
	next_join_row: number | null;
}

/** Make War — full war state for the panel (participants, costs, peace, claims). */
export function getWarState(planID: number): Promise<WarStateResponse> {
	return apiFetch(`/plans/${planID}/war-state`);
}

/** Clandestinely Liaise — which assets the preparer's seat already reads in full, asked by whoever
 *  fills that seat (a Make Demands perform-steps winner). One yes/no per asset: no text, no count. */
export interface LiaiseLookMarks {
	seat_id: number;
	reads_all_asset_ids: number[];
}

export function getLiaiseLookMarks(planID: number): Promise<LiaiseLookMarks> {
	return apiFetch(`/plans/${planID}/liaise-look-marks`);
}

/** Seek Answers — which assets the preparer's seat already reads in full, asked by whoever fills that
 *  seat (a Make Demands perform-steps winner) while a reveal pick is owed. Same shape and the same rule
 *  as the Liaise marks: one yes/no per asset, no text, no count. */
export function getSeekRevealMarks(planID: number): Promise<LiaiseLookMarks> {
	return apiFetch(`/plans/${planID}/seek-reveal-marks`);
}

/** List a game's active wars, plus any ended war that still has an open
 * surrender claim (that claim keeps the row blocked). Used by the turn
 * indicator to flag rows blocked on cost-of-battle payments or claims. */
export function listWars(gameID: number | string): Promise<{ wars: WarStateResponse[] }> {
	return apiFetch(`/tables/${gameID}/wars`);
}

/** How a joiner pays against one opponent: pay-battle-cost's body, without surrender. */
export type JoinPayment = {
	opponent_id: number;
} & (
	{ choice: 'break_asset'; marginalia_id: number } | { choice: 'leverage_two'; asset_id_1: number; asset_id_2: number }
);

/** Make War — uninvited player joins a side. Free during the delay vote (no
 * payments). Once the war is under way it can only be joined in the cost of battle
 * (`WarStateResponse.join_open`), and joining is paying: one payment against each
 * opposing participant who hasn't surrendered, in the same request. */
export function joinWar(planID: number, side: 1 | 2, payments: JoinPayment[] = []): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/join-war`, {
		method: 'POST',
		body: JSON.stringify({ side, payments }),
	});
}

/** Make War — pay this row's cost of battle to one opponent.
 * `surrender:true` after the payment marks the payer surrendered. */
export function payBattleCost(
	planID: number,
	body: {
		opponent_id: number;
		choice: 'break_asset' | 'leverage_two';
		marginalia_id?: number;
		asset_id_1?: number;
		asset_id_2?: number;
		surrender?: boolean;
	},
): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/pay-battle-cost`, {
		method: 'POST',
		body: JSON.stringify(body),
	});
}

/** Make War — claim one asset from a surrendered opposing participant. */
export function takeSurrenderAsset(planID: number, surrenderedID: number, assetID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/take-surrender-asset`, {
		method: 'POST',
		body: JSON.stringify({ surrendered_id: surrenderedID, asset_id: assetID }),
	});
}

/** Make War — propose peace terms. Only the active payer (whose turn it is to
 * pay cost) may propose; the proposer auto-votes accept. If the vote is not
 * unanimous they must still pay using break_asset/leverage_two. */
export function proposePeace(planID: number, terms: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/propose-peace`, {
		method: 'POST',
		body: JSON.stringify({ terms }),
	});
}

/** Make War — accept or refuse the peace offer that stands, from a screen that shows no
 * prices: the server refuses an accept of an offer that has any. A single refusal ends
 * the talks; everyone accepting ends the war. */
export function votePeace(planID: number, proposalID: number, accepted: boolean): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/vote-peace`, {
		method: 'POST',
		body: JSON.stringify({ proposal_id: proposalID, accepted }),
	});
}

/** Make War — the proposer takes their open peace terms back, until the vote closes. */
export function withdrawPeace(planID: number, proposalID: number): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/withdraw-peace`, {
		method: 'POST',
		body: JSON.stringify({ proposal_id: proposalID }),
	});
}

// Make Demands.

/** Make Demands — pick a draft option on your turn in the alternating draft. */
export function draftChoice(planID: number, option: string): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/draft-choice`, {
		method: 'POST',
		body: JSON.stringify({ option }),
	});
}

/**
 * Make Demands — target places a counter Make Demands.
 * Pass `targetPlanID = null` to attach the counter to the target's next prepared plan.
 */
export function counterDemand(planID: number, targetPlanID: number | null): Promise<PlanEcho> {
	return apiFetch(`/plans/${planID}/counter-demand`, {
		method: 'POST',
		body: JSON.stringify({ target_plan_id: targetPlanID }),
	});
}

/**
 * Make Demands — control_leverage winner sets leverage on the *target plan*.
 * Mounted on the target plan, NOT the demand plan. Adds dice from the target
 * preparer's own assets onto the target plan's open roll.
 */
export function demandLeverage(
	targetPlanID: number,
	assetIDs: number[],
): Promise<{
	plan_id: number;
	roll_id: number;
	asset_ids: number[];
}> {
	return apiFetch(`/plans/${targetPlanID}/demand-leverage`, {
		method: 'POST',
		body: JSON.stringify({ asset_ids: assetIDs }),
	});
}

/**
 * Make Demands — keep_or_change_target winner settles where the *target plan*
 * is aimed. Mounted on the target plan, NOT the demand plan. Pass
 * `{ keep: true }` to leave the target exactly as it is; otherwise the ids are
 * re-validated against the target plan type's preparation rules before
 * persisting.
 *
 * Either form is the winner's FINALIZE signal — it is what releases the target
 * plan's roll, which is held open until they decide (they are seeded unready on
 * it). Keeping is a real choice under the rules, so it needs its own call
 * rather than silence.
 */
export function demandRetarget(
	targetPlanID: number,
	params: {
		keep?: boolean;
		target_player_id?: number | null;
		target_asset_id?: number | null;
		/** Clandestinely Liaise only: the new partner's meeting peer. */
		partner_peer_id?: number | null;
	},
): Promise<{
	plan_id: number;
	kept: boolean;
	target_player_id: number | null;
	target_asset_id: number | null;
}> {
	return apiFetch(`/plans/${targetPlanID}/demand-retarget`, {
		method: 'POST',
		body: JSON.stringify(params),
	});
}
