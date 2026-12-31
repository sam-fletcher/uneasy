---
title: "The twelve preparation forms: the owner confirms the drawn words"
order: 21
---

Built as a draft to the rules in [Preparing a plan](../../decisions/screen-anatomy/preparing-a-plan.md), "One set of
rules for the twelve forms" (2026-12-31). The words are each form's (`plans/*/PrepForm.svelte`,
`duel/DuelTermsFields.svelte`, `lib/plans/planSummaries.ts` for Make War's Involves line). **The owner has not yet
confirmed them; the PR stays a draft until they answer.**

**For the owner, in one go.** Each is built as recommended:
1. The labels over each field, the hint in each box, and the notes and lines under them.
2. Make Demands, a target with no rank behind its difficulty (Make Introductions, Clandestinely Liaise): shut, no
   number; open, the difficulty row, and for a liaison with no gap the words "This plan has no roll of its own".
3. Spread Rumors: a watcher sees the ordinary empty box, with no line saying the preparer is writing or keeping it
   secret.
4. The plan a watcher keeps open shows a blank form (`plan-list-holds-still` builds it).
5. Make War's Involves line: "Any number of opponents and allies; others can join later".
6. A partner's name in a label is drawn in capitals, "BOB'S PEER", as other gold sub-headings draw names. Recommended:
   keep it; the other choice is a style rule that keeps a name's own case.

**Once answered:**
- Make any changes, and record the final words in "One set of rules for the twelve forms".
- If 3 stands, amend both rulings in [Spread Rumors](../../rulings/plans/spread-rumors.md): the 2026-11-16 bullet,
  which says there is a line, and the 2026-12-02 one, which has its exact words.
- In [Difficulty without "status"](../../decisions/screen-anatomy/difficulty-without-status.md), replace "Still open:
  what Make Demands shows…" with the answer to 2.
- If 2 stands, add to that file's "A closed row, in every such picker" bullet what a row with no rank shows while shut.
- Delete this file.

**This PR merges before `plan-list-holds-still`'s**, which draws a watcher's own plan with no draft, where the old
watcher line would say the preparer is writing a rumor when they are on another plan.
