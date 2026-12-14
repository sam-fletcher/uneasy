# 7. The table is the reference implementation

Recorded from the owner's ruling on Seek Answers' veto (2026-10-27, audit
rules question 5).

**The tension.** Software can track anything — how many vetoes each player
has used this plan, who was asked what three rows ago, a running tally per
pair of players. When a rule is ambiguous about scope ("veto once" — once
per what?), the richer reading is always available, and it's tempting
because it feels more complete.

**The resolution.** *Uneasy Lies the Head* is designed to be played around a
table with only the game pieces in front of you. A rule that would need
someone to keep a private ledger across turns is almost never what it
means. Read scope as narrowly as the pieces allow: a veto exists *whenever
the option is chosen*, not as a budget spent over the plan.

The converse matters as much. What the physical game *does* make visible —
which plan a player put down, which row it resolves on — the app shouldn't
work to hide either (principle 5).

**The test.** For an ambiguous scope or quantity: *could a table track this
with the cards, notecards, dice and record sheet alone, without anyone
writing a note to remember it?* If not, choose the reading where it can.

**Where the text comes from.** Until 2026-10-27, `THE_12_PLANS_RULES.md`
was a condensed summary, and condensing lost meaning in eleven places —
Spread Rumors' (e) lost its second sentence, "Relish in its glory"; Make
Introductions' "aren't who you thought they were" became "arrive broken".
Of the twelve audit questions, the book's exact wording settled seven
outright. The file is now a **verbatim** transcription with page citations
(`archive/audit/FINDINGS.md` keeps the list of what the old one got wrong). The other
`*_RULES.md` files are still condensed. **When a rules question turns on
exact wording, check the book before escalating it**; the private CLAUDE.md says
how to read it without the columns scrambling. For example, the
glossary defines difficulty as a result from 1 to 6, so a computed difficulty
is always clamped to that band, never left at 0 (2026-11-01, PR #42).

**Worked case — Chronicle Histories' make options repeat (2026-11-01).** The
book doesn't say whether an option can be picked twice. Its own numbers
decide it: a result can be 6, and on a mar up to five players each pick
once, so options must be repeatable or the plan can't be resolved. When a
rule is silent, read it so the game's own bounds can be met.

**Worked case — "keep your head down" stays capped at one (2026-11-03).** The book
lets a Spread Propaganda mar option repeat (p.58), and a repeat adds nothing, so one
esteem lockout could absorb a whole mar. At a table, the live disapproval of the
other players keeps that in check. Online that pressure is far weaker, so the app
enforces it instead. **The test:** does this rule rely on the table's disapproval to
stop a degenerate choice? If so, the app may tighten it. (This sits beside principle
4, not against it: that one is about people stalling a game, this one about a rule
losing the check that made it safe.)
