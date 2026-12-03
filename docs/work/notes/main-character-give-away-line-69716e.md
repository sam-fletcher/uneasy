# Hand-over: say so before a main character is given away or traded

Item: `docs/work/next/main-character-give-away-line.md` (ruled 2026-12-02), deleted in this PR.

## What changed and why

A plan may give away or trade a main character, as the book allows; the replacement gate already
handles the loss once the plan ends. Nothing said so beforehand. Now, where a picker's chosen peer
is a main character, a line under the picker's button says so:

- your own: "X is your main character: you'll choose a new one once this plan ends."
- another player's: "X is <owner>'s main character: they'll choose a new one once this plan ends."

The line is one component, `plans/shared/MainCharacterNote.svelte`. It takes the chosen asset and
the screen's player (`ctx.currentPlayerID`), so a copy reads as the copied player's screen does.
It renders nothing for an ordinary peer or while no peer is chosen.

Wired into the two named plans only:

- Spread Propaganda, give-peer picker (`propaganda/GivePeer.svelte`), under "Give up peer".
- Exchange Courtiers, the fair-trade offer (`courtiers/FairTrade.svelte`), under "Propose trade".
- Exchange Courtiers, the target peer on the prep form (`courtiers/PrepForm.svelte`), under
  "Prepare Exchange Courtiers". A watcher's copy shows it too, because the prep draft is synced.

Other pickers that can give or take a peer were grepped and listed in the PR, not built.

## How it was verified

Against this worktree's code:

- `make check-fast`: exit 0 (3104 frontend unit tests, Go vet, lint, the tracker check).
- Component tests (`plans/shared/MainCharacterNote.test.ts`, 5 cases: own, another's, copied
  player's "your", ordinary peer absent, no peer absent). Written before the component existed, so
  they failed with the module missing, then passed.
- e2e, with the panels reverted to HEAD: the three new "main character" tests fail at "line is
  visible". Restored: they pass.
- Review fix (coordinator, 2026-12-03): in preparation there is no copyContext, so a watcher's copy
  kept the viewer as `currentPlayerID`, and bob watching alice's form read "your" for his own
  main character. The prep form's line now takes the focus player (the preparer) as the screen's
  player. The e2e test "the target, watching the preparer's form…" fails with the fix reverted and
  passes with it.
- e2e, full run of the specs that mention propaganda or exchange (`spread_propaganda`,
  `exchange_courtiers`, `public_record`, `reaim`, `seek_answers`, plus the new
  `main_character_give_away`), against a private server on :8192 and a private database
  `uneasy_claude_main_character_give_away_line_69716e`: 45 passed.
- 375px screenshots, from the actor and from a watcher's copy, attached to the PR.

Not run against this code: `make test-integration`. This PR touches frontend only, and the
integration suite does not render components. Not run: the e2e specs are on :8192 only, not :8090.

## Behaviour changes to look at before merging

- The line appears as soon as a peer is picked, before the recipient or the give-up button, on the
  give-peer and fair-trade pickers.
- Component tests are SSR-only (`svelte/server`, no DOM), and `$effect` does not run there. So the
  pick itself is only checked in the browser (the e2e tests). The component's words are checked by
  unit tests.

## Open questions for the owner

None new. The give-peer and fair-trade picks are local state, so a watcher's copy shows no pending
pick and no line until the actor submits. That is the ruled behaviour: during resolution a copy shows
the actor's options and their picks only once committed; live drafts stay out of resolution
(DECISIONS, "During resolution the copy shows the actor's options"). Saving drafts for late watchers
is deferred (DECISIONS, 2026-12-02).

## Noticed, not fixed

- Other pickers that can give or take a peer, not built (the item limits the line to two plans):
  Make War's surrender "Take" (`war/SurrenderClaims.svelte`, `mwTakeSurrenderAssetHandler`), Propose
  Duel's loser's asset (`plan_propose_duel.go`), Clandestinely Liaise's share
  (`plan_clandestinely_liaise_share.go`), Spread Rumors' transfer route (`plan_spread_rumors_routes.go`)
  and Host Festivity's options (`plan_host_festivity_options.go`).
- In the dev seed a main character is named "<player>'s main character", so the line reads
  "alice's main character is alice's main character: …" there. Real names will differ.

- While starting this session's private server on :8192, I stopped the process already listening
  there. Its folder was `.../worktrees/chronicle-mar-announced-1f0463` (PID 30087), not this
  worktree. I should have checked and left it alone. A message to the sibling session
  `local_2e5434d6-2686-4df7-bb0a-3cecf9f76065` says so.
