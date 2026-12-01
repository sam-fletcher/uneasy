---
title: "Watchers: during a plan, a watcher sees a 1:1 copy of the first waiting player's screen"
order: 65
after: next/watcher-copy-look.md
---

**Ruled 2026-12-01** on the private canvas, page `r12`, rows 5–10. Boards: `R16KaiCopy` (Decree),
`R16FtCopy` (Fair Trade), `R16OwnMove` and `R16Cases` (an optional move of your own; each kind of
viewer), `R16Hidden`, `R16StandIn`, `R16GreyB` (the look). The private decisions file has it under
"Screen anatomy" → "Several players acting". Boards in rows 5–9 were drawn before the look was ruled,
with gold headings and viewer-neutral words: `watcher-copy-look` and the rulings win.

**The rule.** Every player sees one screen. While the game waits on you, it is your own, live.
Otherwise it is a 1:1 copy of the screen of the first player in "Waiting on": the same pieces in the
same order, in the same words. **The test:** set the copy beside that player's own screen. The only
differences allowed are the grey look, the greyed-out buttons that do nothing, and what the viewer
may not see. Anything else is a watcher-only screen, and it goes.

- **Whose screen:** the first name the who-line shows (the server's `acting_player_ids` order, which
  `waitingOn.ts` passes through). When that player finishes, the copy becomes the next one's, with no
  extra mark. A player the game waits on sees their own live screen, never another's copy.
- **A player who has finished:** done but still changeable (the ending vote, a readied roll) keeps
  their own live screen. Done: the first remaining player's copy, with their own part shown settled.
  In a step where everyone fills in the same ballot (the difficulty vote, the delay reveal), that
  settled part is their own locked ballot.
- **An optional move of your own** (nobody waits on it, but the server would accept it now): below
  the copy, under its own sub-heading, live and in normal colours. Drawn only while the server would
  accept it. Host a Festivity's earned makes while guests owe their part are the case. Decree's
  "End the debate" is refused until everyone has decided, so it is not drawn before then.
- **Hidden information:** a copy shows what the actor sees, except what the viewer may not see:
  secret text, duel stakes and dice, Liaise's Secrets We Keep box, and votes and die faces before
  their reveal. The server already masks these per viewer. The trap is client code that decides
  "this is my card, so show its underside" from the player it is drawing as. Draw from the viewer's
  own payload, always.
- **Stand-ins:** nothing special. The stand-in is the one in "Waiting on", so the copy is theirs.
- **Text steps** (Decree's amendment and addendum): a copy of the actor's text box, empty, since
  resolution has no live drafts. Whether to keep drafts is `questions/saved-live-drafts.md`.
- **A stable order:** `ListPlayersMissingMainCharacter` has no `ORDER BY`, so two loads can list the
  players differently and flip a watcher's copy. Order it (by seat).

**Start with** the two that drifted furthest:
- **Propose Decree** (`decree/PendingDeciders.svelte`): one joiner's screen, the first waiting, not
  one per undecided player; no "End the debate" until its step.
- **Exchange Courtiers** (`courtiers/FairTrade.svelte`, `MessyBreak.svelte`, `Riposte.svelte`): the
  actor's sentence *and* picker, as on their screen. Main shows the picker without the sentence.

**Then audit** every plan's resolution steps and the group steps (the difficulty vote, aid or
interfere, the ending vote, the Prologue's closing, Chronicle's mar, Liaise, the delay reveal, the
duel's stakes, a lost main character) against the test. Retire watcher-only pieces ("Submitted so
far", "X is choosing…"). Fix what's small; report a table of plan · step · matches? · done or left.

**Verify** each fixed step at 375px from the first waitee's seat and a watcher's, side by side
(`design/two.cjs` in the private folder), and from a finished player's seat where the step has one.

**Suggested model:** Opus. Twelve plans of judgment calls, and the hidden-information trap.
