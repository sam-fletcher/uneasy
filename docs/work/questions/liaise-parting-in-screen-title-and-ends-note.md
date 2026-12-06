---
title: "Should the Liaise last phase's in-screen title and Things We Share's ends-note also say 'the parting'?"
checked: "RULINGS, the step-headings entry for Clandestinely Liaise (ruled 2026-12-03, log line 2026-12-05): it rules the step heading and the advance log line, and says the in-screen section title and Things We Share's ends-note are not yet ruled. DECISIONS searched for 'parting' and 'see you again': the only hits are the delay-picker amendment and the parting's dice, which concern the picker, not the title or the ends-note. None settles these two strings."
---

The owner ruled that the last Clandestinely Liaise phase is called "the parting" in its
step heading (2026-12-03) and in the advance log line (2026-12-05). Two places still use
the book's question, "When will I see you again?", and the ruling does not cover them:

- **The in-screen section title** for the last phase, asserted in
  `frontend/src/lib/components/plans/planPanelsB.test.ts` and the Liaise e2e spec.
- **Things We Share's ends-note** at
  `frontend/src/lib/components/plans/liaise/ThingsWeShare.svelte`, which reads
  "When Will I See You Again? begins. It is the last step."

Should both say "the parting", so the screen, the heading and the log all name the phase
the same way? If the title changes, the test and the e2e spec change with it.
