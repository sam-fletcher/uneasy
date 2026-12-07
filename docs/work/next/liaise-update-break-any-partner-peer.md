---
title: "Liaise: update or break any of your partner's peers, not only the meeting peer"
order: 307
---

The owner ruled on 2026-12-06 (private rulings file, Clandestinely Liaise) that in Things We
Share, whoever picks "update your peer" or "break your peer" chooses **which** of the
partner's peers, the main character included. The plan's own wording reads either way. The
book's clarification page answers it: you choose which peer (p.69). The page also names
the trade-off as the plan's core: you can cause real havoc, at the cost of a partner who
won't meet again. This reverses the older reading that both options hit only the meeting peer
named at preparation.

The other three options don't change. Look and leverage already take any of the partner's
live assets, and the gift any live non-peer.

## Server

- `clValidateShareTarget` (`handler/plan_clandestinely_liaise_helpers.go:548`) refuses any
  `update_peer`/`break_peer` target other than the meeting peer (lines 587–596). Accept any
  peer the partner owns that isn't destroyed. The owner, game and destroyed checks above it
  already cover that. Keep the marginalia checks: one exists on the chosen peer, untorn, and
  update needs text. The `meetingPeerID` parameter then has no use. Drop it, and its lookup at
  the one caller (`handler/plan_clandestinely_liaise_phases.go:604`). Leave
  `clPartnerMeetingPeerID` alone: `clSecretHeader` (same file, :161) still uses it.
- The two no-op log lines in `handler/plan_clandestinely_liaise_share.go` (:98 and :177)
  say "their partner's meeting peer". Make them say "their partner's peer", and add the
  peer's name with `assetMark` where it's loaded. The update line at :98 also fires when there
  is no target, and then the peer isn't loaded; there, keep it unnamed. Mark glyphs never go in
  a Go string literal.
- Which seat a pick belongs to is decided by the target's owner (`clShareSeat`, called just
  above :604). Check that this still works for a Make Demands winner who is also the partner:
  a pick aimed at the partner's peers, made from the preparer's seat, must land on the
  preparer's seat.

## Screen

`frontend/src/lib/components/plans/liaise/ThingsWeShare.svelte` draws the two options with a
fixed target and no peer picker (`SHARE_TARGETS_MEETING_PEER`, :102; the fixed-target block,
around :212–250). The labels are at :92–93, and the descriptions in
`frontend/src/lib/plans/buffets.ts:121–122`.

- Give update and break a picker of the partner's live peers (`CardPicker`), then the
  marginalia picker for the chosen peer, as now. Label them "Update one of your partner's
  peers" and "Break one of your partner's peers", or shorter if the row is cramped at
  375px. Say "partner's peer", not "meeting peer". Update the `buffets.ts` lines to match.
- Both options need an untorn note on the peer (the server checks it for update as well as
  break). The picker lists only peers with at least one untorn note. When some of the partner's
  peers are left out, one muted line under it says why: "Peers with every note torn can't be
  updated or broken." The "unavailable" note (:217) shows only when no peer is left to choose.
  A blank peer (no notes) isn't offered either, as today. Elsewhere in the app a blank asset can
  be broken, which destroys it; the item keeps Liaise as it is and lists this under *For the
  owner*.
- The break warning (`shareBreakWarn`, :83, from `destructionWarning`) follows the **chosen**
  peer, not `partnerMeetingPeer`.
- **A main character can be picked.** When the pick is break, the chosen peer is the
  partner's main character and the chosen note is its last untorn one, the break destroys it:
  show `frontend/src/lib/components/plans/shared/MainCharacterNote.svelte` before the button,
  as Exchange Courtiers and Spread Propaganda do. The note says the owner will choose a new
  main character, which is only true then, so don't show it for update or for a break that
  leaves the peer alive. (This is the coordinator's call, not an owner's ruling: list it under
  *For the owner*.) The replacement step itself needs nothing new.
- The stand-in's copy ("You hold <preparer>'s side of this meeting", :177) works the same
  picker, over the partner's peers.

## Hidden information

The picks are sealed until both are in: the target lives only in `liaise_choices`, and
`resolution_data` carries just who has submitted (`ShareSubmitterIDs`). Keep it that way. The
chosen peer must not reach the partner, or anyone else, before the reveal. That covers the
WebSocket payload, the plan snapshot and any draft state. The client's picker selection stays
local.

## Tests

- Integration, in `handler/plan_clandestinely_liaise_integration_test.go`:
  - break and update aimed at a partner peer that isn't the meeting peer now succeed;
  - the partner's main character can be broken;
  - a peer owned by a third player is refused, and so is a non-peer;
  - a Make Demands winner who is also the partner, picking from the preparer's seat, aims at the
    partner's peers.

  Show the first failing before the change.
- `frontend/tests/e2e/clandestinely_liaise.spec.ts` matches the old labels (around :423 and
  :490); update it with the labels.
- Stale "meeting peer" wording in comments to fix as you go: helpers.go :538–547,
  phases.go :602–603, share.go :81, ThingsWeShare.svelte's header (:5–8) and :70–80, :97–100,
  :133, and the comments in `plan_clandestinely_liaise_integration_test.go` and
  `plan_make_demands_standin_secrets_integration_test.go` that describe these two options.
- Check `handler/plan_clandestinely_liaise_races_integration_test.go` and
  `handler/plan_make_demands_liaise_integration_test.go` for tests that expect the old
  refusal ("must target your partner's meeting peer"), and update them.
- Run `frontend/tests/e2e/clandestinely_liaise.spec.ts` (with its helper,
  `frontend/tests/e2e/helpers/clandestinely_liaise.ts`) against the worktree
  (`test-worktree`).
- Screenshots at 375px, before and after:
  - the chooser's Things We Share with break picked, showing the peer picker and a
    main-character pick;
  - the stand-in's view of the same step.

## Deploy

No migration and no change to a payload's shape. A pick already submitted against the
meeting peer is still valid. A tab still open on old code can only send the meeting peer,
which stays valid.
