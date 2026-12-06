# Make Demands: the log says "At bob's demand, alice …"

Branch `claude/demander-log-b736c1`. Item: `make-demands-log-at-whose-demand` (deleted).

## What changed and why

The owner's 2026-12-06 ruling: a step a perform-steps winner (the "stand-in") takes in the
preparer's place reads "At bob's demand, alice asked carol: …". In the story the preparer's
character acts and the demander made them, so one line names both. Before, the log said
"bob, the Make Demands winner, moved alice's liaison on" in some plans, named the stand-in
as the actor in others, and named only the preparer in the rest.

- **One home for the wording:** `handler/demand_log.go`.
  - `demandActor(plan, seat)` opens a line with the seat's character, behind "At <demander>'s
    demand, " when `performStepsWinner(plan)` made the preparer's seat act. It keys on the plan
    and the seat, never on who sent the request. Any other seat (a Liaise partner, a target) and
    a winner who is the preparer return the plain name.
  - `breakerActor(breaker)` does the same for breaks and secrets, from the `breaker{Player,
    ChosenBy}` pair PR #337 introduced: the prefix appears exactly when they differ.
- **Words a stand-in types are the preparer's character's too.** Spread Propaganda's "changes
  society undergoes" narration, a player post under the speaker's byline, becomes the system line
  "At bob's demand, alice described the changes society undergoes: “…”" when a perform-steps
  winner submits it (the narration in curly quotes, exactly as typed); the preparer's own post is
  unchanged. Spread Rumors' reveal-the-source gloat and Liaise's take-a-gift line read the same way
  ("At bob's demand, alice took X as a gift; it went to carol under carol's demand."). A
  Make Introductions broken journey now records the preparer's character as the one who tore it
  (it used `ownBreak`, contradicting its own "created" line).
- **Plans:** Chronicle Histories (make-step, wrap), Seek Answers (declare, break-resource,
  reveal-secret, forfeit, asked/answered), Propose Decree (the addendum), Spread Propaganda
  (artifact, break-yourself, give-peer, forfeit), Spread Rumors (the tear, hide-source, forfeit,
  take request), Host Festivity (each host step, "ended the event"), Clandestinely Liaise (advance,
  keep-secret, every Things We Share choice), Exchange Courtiers (riposte choice, break,
  surrender), Make Introductions (an arriving peer: "At bob's demand, alice created the peer …").
- **Shared emitters** take a `breaker` instead of one player id: `EmitMarginaliaTorn`,
  `EmitAssetCreatedBy`, `EmitSecretWritten` (through `secretNotice.By`), and
  `materializeDraftPeer`. Callers with no stand-in pass `ownBreak(id)`, which is the old behaviour.
- **Severity and system codes are unchanged** on every line. Only the wording moved.
- **The seek-answers reveal** now reads "At bob's demand, alice learned the secrets of X.", which
  is true again: the preparer's character learns them (#337).

### What `author_id` carries in `secret.written` / `secret.created`

The **stored author: whoever typed the secret.** For a stand-in's Liaise keep-secret or Spread
Rumors hide-source that is the stand-in; the line's prefix names them, and the body names the
preparer's character. I checked every reader before choosing:

- No frontend reader depends on the event's `author_id` to decide anything: the retinue reads
  secrets from the asset (`ListVisibleSecrets`, whose `author_id` is the stored author), and the
  chat line is rendered from the post body.
- Keeping the typist means the event, the stored row and the "Yours" label all agree.
- Naming the seat instead would have meant a different value from the stored author for the same
  secret.

**Values that move for a stand-in (shapes unchanged):** `secret.written`'s `author_id` on Liaise
(before: the seat, now: the typist; Rumors already sent the typist); `torn_by_id` in
`marginalia.torn` post data and `creator_id` in `asset.created` post data (the preparer's character,
as before for `torn_by_id` where #337 already moved it; the stand-in is only in the prefix). The
payload and post-data shapes are unchanged, and I found no frontend reader of these fields.

## How it was verified

- New `plan_make_demands_log_integration_test.go`, one test per plan driven as a stand-in with
  the EXACT line checked, plus a no-demand twin:
  Chronicle (make step; a mar pick is the stand-in's own role), Seek Answers (declare, reveal,
  asked/answered, break-resource, veto is the vetoer's own), Propose Decree (the addendum; a
  third-party signatory is their own role), Spread Propaganda (artifact and the narration as a
  system line; break-yourself and give-peer on a mar, in their own test), Spread Rumors (tear,
  hide-source, gloat), Liaise (the whole walk with the secret line pinned exactly; the demander who
  is also the partner reads plain for their own seat; take-a-gift with the same player and with
  another player keeping the assets, and the keep-assets-only line unchanged), Exchange Courtiers
  (a messy break is the target's own), Make Introductions (arrival; a broken journey is the
  preparer's tear), Host Festivity (the rumor, the insisted-mar choice and break-yourself, pinned
  exactly, besides "ended the event"). The Liaise and Rumors tests also check `secret.written`'s
  `author_id` and that no secret text is in any line or post data.
  Existing tests that pinned the old wording (EC riposte and surrender, hide-source, wrap, Liaise
  advance, festival end-event) were updated to the new lines.
- **Each new test bites:** I replaced `demandActor`/`breakerActor` with the plain name and the
  stand-in tests failed (the no-demand twins and role carve-outs passed, as they should); dropping
  the preparer-seat check in `demandedSeat` failed the third-party-signatory and Liaise partner-seat
  tests. After the review round I disabled each of the four later fixes in turn (the propaganda
  system line, the gloat prefix, the Liaise gift branch, the broken-journey breaker) and its test
  failed. Restored afterwards.
- A rendered-text check (`requireNoWinnerTitle`) fails any log line that still says "Make Demands
  winner"; it reads the log, not the source. **No static guard** that fails when a stand-in-reachable
  log call skips the helper: the reachable calls are decided by seat and role, not by a call
  shape a lint can see, so I judged one not cheap. The per-plan stand-in tests are the guard.
- `make check-fast`; the full `make test-integration` on a private database before the review round
  (one existing assertion, EC's "the preparer may not break", needed the new wording; fixed and
  rerun), and the whole handler integration package again after it;
  the Liaise, Liaise secret-text, Propose Decree, Seek Answers, Chronicle, Exchange Courtiers,
  Host Festivity, Spread Propaganda and Spread Rumors e2e specs (96 tests) before the review round,
  and the Propaganda, Rumors, Liaise (with its secret-text spec), Make Introductions and Host
  Festivity specs (50 tests) after it, each against this branch's own server.
- Screenshot at 375px, before (the base commit) and after, on one database, of a demanded
  liaison's lines in the chat feed.
- **Not run:** the e2e specs for the other plans; a live two-browser check of the new lines over
  WebSockets (the lines arrive as ordinary system posts, no event shape changed); a second
  screenshot pair for Seek Answers or the festival (the integration tests pin those lines).
  The carve-out tests for Seek Answers' veto, Chronicle's mar pick and EC's messy break pass
  whichever way the helper works, so they guard the call sites, not the helper; I did not
  mutate those call sites.

## Behaviour changes to look at before merging

- **Deploy:** no migration, no change to stored `resolution_data`, and no change to the shape of
  any payload or post data. Some **values** move for a stand-in's step (see "What `author_id`
  carries"): `secret.written`'s `author_id` on Liaise, and `torn_by_id` / `creator_id` in post
  data. I found no frontend reader of them. Posts already in the log keep their old wording and
  values; nothing is rewritten.
- A stand-in's line now names the preparer's character as the actor where it used to name the
  stand-in (Seek Answers' "declared"/"broke"/"learned", Chronicle's narration, the addendum
  placed "by" the signatory). The demander is only named in the prefix.
- Host Festivity's end-event line is now "At bob's demand, alice ended the event, leaving 3 earned
  makes unclaimed." (it said "the host's 3 earned makes").
- A `secret.written` line for a stand-in's Liaise or Rumors secret reads "At bob's demand, alice
  wrote a secret on X"; the secret text is still never in the line.

## Open questions for the owner

- Two result lines a stand-in's step leads to were left plain: Chronicle's "shapes the scene from
  history" and Propose Decree's "The decree was enacted, signed by …". See
  `questions/make-demands-log-unprefixed-lines.md`. (A victim's reply to a take and the Seek Answers
  veto stay plain: those players act in their own role, as the ruling says.)
- Still open from #337: whose tear it is on record and who it is news to
  (`questions/make-demands-tear-record-and-news.md`); Liaise's Things We Share break and the
  Festivity insisted-mar break still pass `ownBreak(seat)`, so their stored `torn_by` and tear news
  follow the seat, and their log lines follow the same pair.

## Noticed, not fixed

- The tear line reads "… marginalia “x” on **Asset** rowan, how has the asset changed?": the owner's
  name follows the asset with no punctuation. It predates this change (`brokenAssetPrompt`).
- `performStepsWinner` returns 0 on a database error, so a transient error would drop the prefix
  from that one line. It matches the helper's existing behaviour.
- The default Liaise secret header can read "Met rowan's rowan's main character" when the meeting
  peer is a main character named "<name>'s main character" (seeded dev games; not checked against
  a real game). From #337's note.
