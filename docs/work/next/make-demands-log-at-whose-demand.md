---
title: "Make Demands: log a stand-in's steps as \"At bob's demand, alice …\""
order: 305
after: next/make-demands-who-reads-secrets.md
---

The owner ruled on 2026-12-06 (private decisions file, "Chat and the action log") how
the log words a step that a Make Demands perform-steps winner takes in the preparer's
place: "At bob's demand, alice asked carol: …". The preparer's character acts, and the
prefix names the demander who made them.

- **What the step leaves on the board stays the preparer's:** an asset's creator, a
  rumor's source, the signatory, which asset holds a secret.
- **A third party acting in their own role gets no prefix.** For example, the player
  who answers a question, or the target choosing a mar.

This item comes after the secrets item, because both reword the same Liaise and Rumors
secret lines.

## Lines to change (checked against `main` on 2026-12-06; re-grep before starting)

- **Name the stand-in only:**
  - Chronicle Histories: make-step narration.
  - Seek Answers: "declared", break-resource's "broke", and the reveal's "learned the
    secrets of".
  - Propose Decree: the addendum ("placed the signatory's addendum").
  - Spread Propaganda: the "changes society undergoes" chat post.
  - Spread Rumors: the break's `EmitMarginaliaTorn(player.ID)`, and hide-source's
    `secret.written` announcement. Hide-source's own line already names both players
    and should switch to the shared wording.
  - Host Festivity: "ended the event".
- **Name the preparer only:**
  - Clandestinely Liaise: Things We Share's look, break, take and "rewrote a
    marginalia", and its `secret.written` line.
  - Seek Answers: the asked, answered and vetoed lines (the asker is the preparer's
    character).
  - Spread Propaganda: break yourself, and give-peer.
- **Already name both, as "X, the Make Demands winner, …":**
  - Exchange Courtiers: the riposte announcement, its break and its surrender.
  - Liaise and Chronicle: the step-advance and wrap lines (`plan_resolution.go`,
    `plan_clandestinely_liaise_phases.go`).

  Move them to the shared wording.

## How to build it

- **One helper builds the prefix from the plan.** It keys on
  `performStepsWinner(plan)`, not on who sent the request: Liaise's Things We Share
  lines post on whichever seat submits second. It returns an empty string when the
  preparer performs their own steps.
- **Lines from the shared emitters also need it.** `secret.written`,
  `marginalia.torn`, `asset.destroyed` and the asset-created post each take an actor
  id and need a way to carry the prefix.
- **Finding the lines a stand-in can cause.** Look at the callers of these guards and
  the posts they lead to:
  - `requireResolutionActor`, `requirePlanPreparerOrStandIn` and `actsForPreparer`
  - `srAuthorizeActor`
  - Seek Answers' actor checks
  - Liaise's seat checks (`clSeatsFor` and friends)
  - the Host Festivity host routes

## Done when

- **A test per plan drives a step as a stand-in and checks the line,** and a test with
  no demand checks the line is unchanged.
- **A guard, if one is cheap,** fails when a log call a stand-in can reach skips the
  helper.
- **Out of scope:** the on-screen panel wording ("the Make Demands winner"). The owner
  left it as it is.
