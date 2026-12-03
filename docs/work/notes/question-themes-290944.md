# Hand-over: the open owner questions, themed and settled (2026-12-02)

Branch `claude/question-themes-290944`. A tracker PR: no product code changes, apart from three code
comments that pointed at deleted question files.

## What happened

The coordinator asked for the 34 open questions (and the owner-waiting `next/` items) to be grouped by the
gap behind them, checked against the private rulings, decisions, principles and the book, and put to the
owner in an order. About two-thirds turned out to be answered already by a general ruling, a principle or
merged code. The owner accepted that list in one go (30 of 31 items, including one question filed meanwhile; `/resolve` waits on its wording).
The rulings are recorded in the private files.

Why so many were already answered: a ruling is read as settling only the case it names, so sessions did not
apply general rulings (one step at a time, round 16's watcher copies, round 14's "a warning only where you
can act on it") to cases they didn't name. A question file whose `checked:` names the principle tests tried
would have caught most of them.

## Tracker changes

- **27 questions deleted** as answered. `resolve-retry-route` stays until the owner OKs the private wording that amends the line keeping `/resolve` as a recovery route; its code comment stays too. `next/log-and-server-gaps.md` deleted (its one gap is now
  `chronicle-mar-announced`).
- **7 build items added:** `make-introductions-mar-in-order` (Sonnet), `festivity-end-event-and-notice-grey`,
  `chronicle-mar-announced`, `game-words-duel-and-focus`, `asset-card-picker-modes`,
  `make-demands-draft-taken-cards`, `main-character-give-away-line`. None depends on another; the first
  touches server state, the rest are mostly display.
- **1 question added:** `ready-footer-wording` (the part of the aid-or-interfere question left open).
- **Edited:** `plan-polish-leftovers` (the "you" audit narrowed to stand-in and keep-assets copy; the focus
  line moved to a build item), `log-guard-followups` (left to the coordinator, no wording ruling needed),
  `step5-double-action-and-rumors-flake` (its stale-comment fix is unblocked).
- **STYLE_GUIDE** at-risk paragraph and two code comments repointed at the rulings.
- `LEGACY_QUESTIONS` in `tracker.py` still lists some deleted names; its comment says that's harmless.

## Still open with the owner

- One grilling round in this session: step headings (Liaise's phases, several picks), game words in
  general, a player's words in log lines (`log-line-breaks`, `next/log-lines-with-unquoted-player-words-are-parsed`),
  the own-move sub-heading, the Ready footer, the Make Demands pre-roll deferral, and where Host Festivity's
  difficulty meter sits (unblocked by #234).
- A Make War rules round (`war-many-sides-and-alliances`, `make-war-peace-proposal-loose-ends`).
- The owner's own phone checks (`next/real-device-checklist`); set pieces wait for the next design board.
- `resolve-retry-route`: the owner chose no retry job; the wording that amends the private decisions line is
  shown to them before saving. Then delete the question and fix the comments in `handler/plan_resolution.go`
  and `handler/row_state.go`.

## Where each deleted question is answered

Private files, by section and the bullet's lead words.

| Question | File · section · bullet |
|---|---|
| add-line-pronoun-for-assets | DECISIONS · Screen anatomy, asset card · "Ruled 2026-12-02, from the open questions" |
| aid-or-interfere-ready-is-still-live | RULINGS · Dice rolls · "Ready locks a player's side…" (footer: `questions/ready-footer-wording.md`) |
| break-importance-owner-only | PRINCIPLES · 3 · "Severity is part of the punctuation" (amended 2026-12-02) |
| chronicle-mar-announcement | RULINGS · Chronicle Histories · "A mar is announced when the dice land" |
| draft-picker-sees-taken-options | DECISIONS · Screen anatomy, Make Demands' draft · "…so the cards must show it" |
| duel-type-wording | RULINGS · Propose Duel · "The type is 'a duel of wits'…" |
| festivity-abandoned-peer-break-severity | RULINGS · Host Festivity · "That automatic break logs at Default" |
| giving-away-a-main-character | RULINGS · Assets and main characters · "A plan may give away or trade a main character" |
| how-planning-works-explainer | DECISIONS · Rankings (round 15) · the plan page's help row (built) |
| kept-secret-line | RULINGS · Spread Rumors · "A watcher's copy of the rumor field reads…" |
| leverage-chip-and-die-on-a-committed-card | DECISIONS · Screen anatomy, asset card · "Ruled 2026-12-02, from the open questions" |
| mi-mar-post-lists-fates | RULINGS · Make Introductions · "No closing summary of the fates" |
| old-hide-source-secrets-keep-escapes | RULINGS · Secrets and hidden information · "Hide-source secrets stored before the curly-quote fix…" |
| one-step-at-a-time-calls | RULINGS · Plans in general · "'One step at a time' is a general rule…" |
| pass-focus-only-after-scene | RULINGS · Turns, scenes and the record · "A turn is always the scene, then step 5…" |
| picker-at-risk-whose-cards | DECISIONS · Marks (round 14) · "…and only your own" |
| plan-panels-b-main-button | RULINGS · Exchange Courtiers · "Riposte's main button…" |
| riposte-last-marginalia | RULINGS · Exchange Courtiers · "Riposte refuses a break that would destroy the peer" |
| saved-live-drafts | DECISIONS · Deferred designs · "Saving live drafts for late watchers" |
| scene-panel-focus-line | DECISIONS · Difficulty without "status" · "The same test for other game words" |
| scene-where-picker-secret-eye | DECISIONS · Screen anatomy, asset card · "Ruled 2026-12-02, from the open questions" |
| spread-propaganda-interferer-tie | RULINGS · Spread Propaganda · "A tie for the top interferer…" |
| spread-propaganda-short-mar | RULINGS · Spread Propaganda · "A mar short of targets is done once every valid pick is made" |
| step-label-two-asks | RULINGS · Make Introductions · "The mar runs in order…" (its only case goes) |
| take-tick-read-aloud | DECISIONS · Difficulty without "status" · "The same test for other game words" |
| watcher-copy-host-end-event | DECISIONS · Several players acting, Round 16 · "Edges, ruled 2026-12-02" |
| watcher-copy-warning-notice-colour | DECISIONS · Several players acting, Round 16 · "Edges, ruled 2026-12-02" |

## Follow-up: `/resolve` (branch `claude/resolve-no-retry`)

The owner approved the wording on 2026-12-02 and it is recorded: the private decisions line that kept
`/resolve` "because it recovers from a defect" now says what each route does, and that neither retries a
failed `OnResolve`. `resolve-retry-route` is deleted, with `next/step5-double-action-and-rumors-flake`
(its last point was the stale `broadcastRowState` comment, now fixed alongside `ResolvePlan`'s).
