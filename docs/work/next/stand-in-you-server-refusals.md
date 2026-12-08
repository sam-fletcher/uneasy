---
title: "Server refusals that say \"your\" to a stand-in about the preparer's things"
order: 74
---

From the "you" audit (`notes/dazzling-proskuriakova-fdc894.md`, 2026-12-08). Low priority: each message is a
handler guard that a stand-in's own screen can't normally trigger (the pickers list only valid targets), so a player
meets one only after a stale tab or a double tap. But in each one the "your" is the preparer's (or host's), and the
reader is the stand-in who acted. Rewording them to name no one ("the preparer's asset", as `plan_spread_rumors_routes.go:1058`
already does for the hide-source step: it checks `shelterOwner != callerID`) is a small, mechanical change.

- `handler/plan_spread_propaganda.go:742` "peer must be one of your own assets" (give-peer) and `:867` "you must break
  one of your own assets" (break-self): the asset must be the preparer's, the caller is the stand-in.
- `handler/plan_seek_answers.go:183`: "you must break %d more of your own resources before completing" (`CanComplete`).
- `handler/plan_exchange_courtiers.go:239`: "option %q is beyond your margin of %d" (the margin is the preparer's roll).
- Host Festivity, the host's steps a stand-in drives (keep guest wording where a guest reaches the same string: `:194`
  and `:231` also serve a guest taking with their own make, where "your retinue" is right; `:194` also has a typo,
  "is not in available"): `plan_host_festivity_options.go:194,231` ("take into your
  retinue"), `:292` ("one of your own peers"), `:297` and `:356` ("your main character"); `plan_host_festivity_routes.go:370`
  ("you have no extra makes left to take", the makes are the host's).
- `handler/plan_clandestinely_liaise_helpers.go:573`: "Things We Share options target your partner's assets". A
  stand-in holds the preparer's seat, so "your partner" is the preparer's partner.

Checked and left out because the reader is the right player: the leverage guards in `rolls_leverage.go` (a roller's
own roll; the control-leverage winner has its own route), the join/duel/stake guards (a player's own seat), and the
push-notification strings ("The game is waiting on you": the stand-in is the waitee). Add a test per message that
reaches the stand-in's request (`gametest`), with the demand in place.
