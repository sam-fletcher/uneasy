# 5. The players always know; only the characters can be fooled

Recorded from the owner's ruling on Spread Rumors' source options
(2026-10-26, audit rules question 1).

**The tension.** Several options read as concealment — "hide yourself as
source", "keep it secret", "anonymous". Taken literally in software, they
invite hiding which *player* did something: suppressing a log line, masking
a name, keeping a plan type off the record.

**The resolution.** Around a physical table that is impossible — everyone
saw you put the Spread Rumors card down, saw which row it resolves on,
waited on you while you resolved it. The digital version could hide some of
that, but only by breaking the "Waiting On" bar, the record and the log, and
**it isn't wanted anyway: dramatic irony is fun.** Watching a character be
fooled by something every player at the table knows is one of the game's
pleasures, not a leak.

So concealment options act on the **fiction**. "Hide yourself as source"
means the *characters* don't know who started the rumor; the players still
do, and the log says so plainly. The one thing that is genuinely hidden
from players is **secret text** — the content written on an asset's
underside, held in the Secret table.

**Amended 2026-12-03 (owner, round 21): the carve-out has two parts.** The
first wording said secret text was "the whole carve-out", which read against
choices the app already sealed (the difficulty vote's ballots, the delay
reveal's faces). Two things are hidden from players: **the text of a Secret**,
and **a choice that hasn't taken effect yet** (a vote or a delay face before
its reveal, a Shake-Up counteract before it fires). Nothing that has
*happened* is hidden: when a choice takes effect, the log names it and who
made it.

**The test.** When an option says hide, conceal, secret or anonymous, ask
*hidden from whom?* Default answer: from the characters. Hide something from
the players only if it is the text of a Secret, **or a choice that hasn't
happened yet: ask "has it taken effect?" If not, it may stay sealed until it
does.** (This is the design reason behind the existing house rule of logging
both levels — see ADR-006, "The dramatic-irony convention".)

**Worked case — Spread Rumors (d) and (e).** (d) "hide yourself as source"
hides the spreader's *character*: without it, the characters know who
started the rumor. (e) is not the opposite of (d) at all. The book's full
text is *"Reveal yourself as the source of the rumor. Relish in its glory."*
— and the second sentence, which our condensed rules file dropped, is the
point: it is *gloating*, an expressive beat,
and its effect is a deliberately extravagant log entry rather than a change
of attribution. An option whose only effect is expressive still has to look
like something happened.

**The same two options on a mar (built 2026-10-28).** The counter-rumor's author is
the *target* player, so (d) hides **their** character and the secret goes under
**their** asset; (e) is **their** gloat. The source rule is symmetric: the author
unless they hide.

**And the secret rumor the pre-roll makes public.** "Keep it secret *for now*" is
hidden from *whom*? From the **characters**, until the plan's own narration: stating
the rumor in the pre-roll is the player putting it on the table, so it becomes public
at that moment — on a make or a mar — and the Secret row stays where it is. The rule
that keeps this inside the carve-out ("only secret *text* is hidden from players"):
**the server never copies a Secret's text anywhere**; the text is public only because
the *player typed it*. (A plan that rolled before the pre-roll existed has no stated
rumor and falls back to the old reading, so it can finish.)

**Worked case — a pending surrender claim after the war ends (2026-10-31).**
When a surrender ends a Make War war, the claim is still owed (each opponent
takes one asset of their choice, p.49), and the row waits on the claimant.
Meanwhile everyone else sees the ended war's panel and one line, "X is
choosing one of Y's assets to take", under the Waiting On bar. The owner
accepted this view as it is, and said it is **not a principle of its own**.
The rule of thumb is broader and only a nice-to-have: almost any panel can
show a read-only view to every player who is waiting on someone else to act.
Build one when it's cheap; never treat its absence as a bug.

**Worked case — which asset holds a secret (2026-11-01).** How many secrets
an asset hides, *and which asset just received one*, are always public: the
game doesn't test whether players remember which counter went up. So every
new Secret, in any plan or circumstance, posts one log line naming the asset,
and the author too, even where the fiction hides authorship from the
characters (Spread Rumors' hide-source). Never the text. In Clandestinely
Liaise each player's choice of holding asset is public, and the log names it;
the code that used to mask that pick was removed. One generalized line, not
per-plan custom ones (`writeSecret`, PR #43).
