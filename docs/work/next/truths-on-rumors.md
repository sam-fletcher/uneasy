---
title: "Seek Answers' truths on the Public Record's Rumors tab, marked TRUTH"
order: 356
after: next/record-peek.md
---

Ruled by the owner on 2026-12-13, on the "Laws, rumours and tones while
writing" design board (canvas cards `LR6-02`, `LR6-03`). The ruling is in
the private decisions file (Screen anatomy, "Seek Answers' truths join the
Rumors tab").

The problem: a declared truth shows only as a log line in its plan's thread
in chat, and the record's row for the plan says just "Seek Answers · MAKE".
Nothing gathers the truths, yet a new truth "can't contradict any truth
already known to the table".

**Ruled:**

- **Every truth known to the table is listed on the Rumors tab, after the
  rumours, marked TRUTH.** This follows treaties, which come after the laws
  on the Laws tab marked TREATY. The tab keeps its name.
- **The mark is the point.** A rumour can be disputed by another rumour,
  but a truth can't be contradicted at all, so a truth must never read as
  hearsay.
- **Seek Answers' truthful answers count.** Each is shown as its question
  and its answer: "Who paid the garrison last winter? — Nobody. They were
  paid in promises."
- **A new truth lights the Rumors tab's dot,** as a new rumour does.
- **Each truth still stays in its plan's thread in chat.**
- **The "Laws, rumors and tones" card follows the tab.** Its Rumors section
  lists the truths in the same way, after the rumours, marked TRUTH. That is
  why this item comes after `record-peek`.
- **Rejected:** truths in a section or tab of their own, and leaving them in
  chat only.

**Build:**

- **Which truths count:**
  - every declared truth and every truthful answer, from the moment its
    log line is posted, while the plan is still resolving;
  - on a mar as well as a make: a mar picks from the make list too
    (`ApplyChoice` handles both), so don't filter on the result;
  - not a pending, unanswered question, and not a vetoed one: neither has
    an answer.
- **Each truth needs a `rev` drawn from `laws_rumors_rev_seq`,** as a law
  or a rumour has. The Laws and Rumors dots compare each entry's `rev`
  against the player's marker (`player_laws_rumors_seen`, migration 058;
  `db/queries/laws_rumors.sql`). A list derived on the client has no rev, so
  it can't light the dot. So the server feeds the tab, and when a truth is
  declared or answered it catches the author's own marker up, as it does
  for a rumour (`lib/lawsRumorsSeen.ts`). Where to store a truth and its rev
  is open: in the plan's `resolution_data`, or in a table of its own as
  treaties have. Either way the rev is required. Say which you chose and
  why. A new table means a migration (a one-way door).
- **Order (build guidance, not ruled):** oldest first, so the list reads as
  the table learned it. If each truth stores a rev, the rev gives the order.
  If not, order by plan, then truths before answers within a plan: today
  `declared_truths` is a list of strings and `answered_questions` a separate
  list, neither with a time (`game/plan_seek_answers_data.go`).
- Check the Rumors tab, its dot and the card at 375px with two truths and an
  answer alongside the rumours, as a player who didn't write them and as the
  one who did.
