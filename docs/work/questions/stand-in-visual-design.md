---
title: "How does the screen show that a Make Demands winner has taken over part of someone else's plan?"
checked: "Decisions, round 16: stand-ins need nothing special in a watcher's copy, because the stand-in is the one in \"Waiting on\". That settles whose copy it is, not how the take-over looks. Decisions, \"Make Demands in the log\": the log line names the demander and the preparer's character; it covers the log, not the plan screen. Design principle 9 (private): it says which steps go to the winner and which facts stay the preparer's, not how either is drawn. DemandBanner.svelte draws the demand as plain sentences by design (\"plain rules, so no box and no colour\"). No board has drawn the stand-in: the owner raised it on 2026-12-08 as never designed."
---

Raised by the owner on 2026-12-08. A Make Demands winner can take control of parts of another
player's plan:
- **perform steps:** the winner makes the preparer's make/mar choices;
- **keep assets:** the winner receives what the plan would give the preparer;
- **keep or change the target.**

Today the screen explains this in prose. `plans/demand/DemandBanner.svelte` sits above the demanded
plan, under `TargetPlanDemandOverlay.svelte`, and each plan's steps carry their own sentences about
who acts "in their place". There has never been a visual design for it. The "you" fixes
(`next/stand-in-you-copy.md`, `next/stand-in-you-server-refusals.md`) correct pronouns in that text
but don't change how the take-over is shown.

**For a design board.** How does a player see, at a glance:
- that a plan has been demanded, and by whom;
- which steps are now someone else's to take, and whose screen they're on;
- who receives what the plan makes;

from each seat: the preparer, the stand-in (the perform-steps winner), the keep-assets winner, the
plan's target or partner, and everyone else? Can marks, names and placement carry what the prose
carries now, so the prose shrinks?

Plans with a step a stand-in takes (grep `perform_steps` in `frontend/src/lib/components/plans/`):
- Seek Answers, Propose Decree, Clandestinely Liaise, Spread Rumors, Host Festivity;
- Exchange Courtiers, Spread Propaganda and Chronicle Histories (their make/mar pickers).

Take `questions/stand-in-writes-in-first-person.md` on the same board: whom a typed prompt's "you"
names is part of the same picture.
