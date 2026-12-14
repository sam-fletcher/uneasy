# 2. Preparation is a sketch; resolution is the commitment

**The tension.** Anything a player must write at preparation time could, in
principle, be written once and reused at resolution — so why ask twice?

**The resolution.** Because a plan resolves three to six rows after it is
prepared, and the board moves a lot in between. Assets get taken, broken
and leveraged; laws pass; the thing the plan was about may not exist any
more. A description written at prep time is describing a world that has
since changed.

There is a second, softer reason that matters just as much: **players
should not feel they have to nail it at preparation.** If the prep note is
the final word, every preparation becomes a small performance, and the
pressure is in exactly the wrong place — at the moment the player knows
least about how the fiction will land. Prep notes should feel like sketches
or drafts. The commitment comes later, when the player can see what the
plan actually walked into.

**The test.** When deciding where a piece of player-authored text belongs:
*would this plausibly be different by the time the plan resolves?* If yes,
the authoritative version belongs at resolution, and whatever was written at
prep is a draft — the UI should look and read like a draft, and the
resolution step should offer it back as a starting point rather than a
commitment already made.

**Corollary.** Prep-time text should never be presented to other players as
though it were final, and resolution UI should not make a player retype
from scratch what they already sketched.

**Worked case — offering the draft back at the SP/SR pre-roll (2026-10-28).**
The open tension (below) was whether resolution should pre-fill from the prep
note, show it alongside, or leave the player to re-read it. Decision: **ask what
the resolution prompt wants.**

- If it asks for *the same thing the draft says* — SP's "summarize the message and
  describe how you've been spreading it" is the prep note ("message and methods")
  said again; SR's "state the rumor" is the rumor — the field **starts pre-filled**,
  marked as a draft ("starts from your preparation note, which was only a sketch —
  change whatever the last few rows have changed"). Making someone retype their own
  sentence is the corollary's exact failure.
- If it asks for *something the draft never held* — SR's "how you're spreading it"
  — the field **starts blank**. A draft can't answer it, and a field that must be
  written fresh is what stops the step being a bare "Next".

Show-alongside was rejected because the only reader of the draft is its author: it
would cost a tap and a copy for nothing. The feared harm of pre-filling — hitting
submit on stale text — is small here: submitting unchanged is an affirmation, not
an error; the button names the act ("Post & open the roll"); and the form says who
reads it. **Everyone else never sees prep text as final:** during the step the draft
is labelled "As prepared — a draft, restated before the roll", and the moment the
step is done the *stated* text replaces it in the card. A kept-secret rumor's draft
is not shown to anyone but its author (it is fetched through the ordinary
grant-checked secrets endpoint, so no new leak path). *If playtesters submit stale
drafts, flip SP to show-alongside first — it is the plan whose prompt and draft are
nearly identical.*

**Worked case — a secret field never starts from a public draft (2026-11-20, Clandestinely
Liaise's Secrets We Keep).** The step asks each player to write the meeting, which is the
same thing the preparer's note says, so the SP/SR case above would pre-fill it. But the note
was posted to the whole table at preparation and the field is a secret: pre-filled, one tap
keeps a "secret" everyone has already read. Decision: **the box starts empty, and the note is
shown just above it as a reminder.** The test for next time: pre-fill only when the field is
no more hidden than the draft; when a public draft feeds a hidden field, show the draft
alongside. [PR #107]
