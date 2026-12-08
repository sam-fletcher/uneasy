# The "you" audit: copy a stand-in or keep-assets winner reads

Audit only; no product code changed (2026-12-08).

## What changed and why

Deleted `next/plan-polish-leftovers.md` (the audit was its last bullet) and filed the findings:

- `next/stand-in-you-copy.md`: 7 cases of client copy where a stand-in reads "you"/"your" for the preparer
  (Spread Propaganda 2, Exchange Courtiers buffet, Chronicle buffet, Liaise Things We Share 1 and Secrets We
  Keep 2 lines).
- `next/stand-in-you-server-refusals.md`: 5 groups of handler refusal strings (11 messages) that say "your"
  about the preparer's or host's things. Low priority: the UI doesn't offer a stand-in the request that triggers them.
- `questions/stand-in-writes-in-first-person.md`: 7 borderline prompts where the stand-in *writes* text for the
  preparer's character (Seek's question and truth, Decree's rider, Chronicle's summary). Owner's call.

The keep-assets winner turned up one case of their own: Spread Propaganda's artifact form never says who receives
the artifact (the server gives it to the keeper). Every other recipient line already uses `planActors`.

## How it was verified

Method: grepped `you|your|yours|yourself|you're|you'll` across `frontend/src/lib/components/plans` (346 hits,
about 40 files) and the rest of `frontend/src/lib` plus `handler/` and `game/` (193 hits), dropped comments, and
read every hit against who can be reading it. Rulings read first: principle 9, RULINGS "Make Demands", DECISIONS
"Make Demands in the log", "Several players acting" round 16 (a watcher's copy keeps the actor's "you", so that
case is closed), and the recurring-bug-shapes list.

For the suspects, I rendered the panel from the stand-in's and the keeper's seats with a throwaway vitest
(modelled on `standInLines.test.ts`; deleted, not committed) and read the sentences containing "you": Spread
Propaganda (make and mar), Chronicle (make, mar), Exchange Courtiers (make), Things We Share, Secrets We Keep, When
Will I See You Again, Propose Decree (enact, addendum with the preparer as signatory), Host Festivity.

Not done: no 375px screenshots (the render text settled each case, and none is about layout). The Seek, Spread
Rumors and Make Introductions post-roll states I drew with minimal fixtures drew only the demand banner, so those
plans were judged from source plus the existing `standInLines.test.ts` cases, not from my own render. The server
refusals were read, not triggered. `make check-fast` is the check on the tracker files.

## Plans gone through, and what was checked

- **Make Demands** (banner, perform-steps wording, draft picker, leverage and retarget forms, counter-demand,
  narration, `buffets.ts`): fine. "You" there always names the winner or demander reading it; the preparer is
  named by `PlayerName`.
- **Exchange Courtiers**: Riposte, fair trade, messy break, pick header (`peerGoesTo` via `planActors`), the
  make list's `neutralDesc` fine. **Wrong:** the buffet (`EC_BUFFET_TABS`). The brief's starting points
  `courtiers/shared.ts:95-98` and `FairTrade.svelte:92` are comments and a snippet that already name the recipient: fine.
- **Spread Propaganda**: break-self and give-peer forms, the mar's header and "take every one you can" fine.
  **Wrong:** the mar option labels for a stand-in, the artifact heading, no recipient named.
- **Chronicle Histories**: the line others read, "the scene stays open until {stand-in} wraps it", is fine (tested). **Wrong:** buffet "your result". Question: the actor's own prompts (summary, "stays open for you to play out").
- **Seek Answers**: pick options, mar penalty, the veto line (rank is the preparer's fact, said to the answerer) fine.
  Question: "Your question", "The truth you declare".
- **Spread Rumors**: hide-source box, take consent, source options, counter-rumor line fine (stand-in cases already
  handled and tested). `AfterChoices.svelte:216` "that you spread the rumor" is only drawn to the preparer.
- **Make Introductions**: author marginalia ("joining your retinue" is said to the receiving player, who may be the
  stand-in naming themself: fine), mar fates, resolve peer fine.
- **Propose Decree**: Enact (`decree/shared.ts:31-32` is a comment; the resource line names the recipient) fine;
  join, amend, open debate are each player's own. Question: the addendum "your rider".
- **Propose Duel**: stakes and bouts are the duellists' own (stand-in is fenced out); the post-roll take is tested.
  The only "you" in `RollPhase` is "when you submit". Fine.
- **Host Festivity**: the host's make picker and mar cards use `amHost` and `standInMarOpts`: fine. The buffet's
  option descriptions are second person for whichever guest is rolling ("They'll join your retinue"): checked, fine,
  since every reader of that tab is a guest weighing their own roll; the host's list has its own neutral twin.
- **Clandestinely Liaise**: Things We Share hints, the Secrets We Keep who-can-read line and Together At Last advance
  line fine. **Wrong:** `ThingsWeShare.svelte:286`, `SecretsWeKeep.svelte:127,191`. "Each of you reveals a die for
  how many rows until you meet again": checked, fine.
- **Make War, Prepare/Refresh rows, Shake-Up, the dice panel**: no stand-in or keeper role exists there (a war can't
  be demanded against). The dice panel's "Leverage from your retinue" and "waits for your Make Demands choice" are each
  the reader's own.
- **Server-written copy**: every `you|your` string in `handler/` and `game/` read; the plan-route ones that a
  stand-in can reach are the second item above. Push notifications are addressed to the waitee, who is the stand-in.

## Behaviour changes to look at before merging

None: docs only.

## Open questions for the owner

`questions/stand-in-writes-in-first-person.md`: whether a prompt for text the stand-in writes says "you" to the
stand-in or names the preparer. Recommended: keep "you", except the Decree rider.

## Noticed, not fixed

- No test renders the Propaganda, Chronicle or Exchange Courtiers buffets from a non-preparer's seat; that is how the
  buffet cases got through. The fix item asks for them in `standInLines.test.ts`.
