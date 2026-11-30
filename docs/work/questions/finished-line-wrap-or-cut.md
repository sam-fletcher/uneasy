---
title: "Should a finished line that can run long wrap instead of being cut at 375px?"
checked: "Read docs/STYLE_GUIDE.md (the finished-step rows and the 'What was fixed at preparation' note) and the FinishedStep.svelte header: only the preparation line wraps (FinishedStep wrap), because its facts are its point; no text says whether other finished lines may. Private DECISIONS.md, Screen anatomy (the bouts ruling: a name clamps at two lines with an ellipsis) and Foundations (runts): they fix how names and runts behave, not whether a finished line may wrap. Open."
---

The bouts' finished line ("Bouts: alice won no dice, bob won no dice, 2 lost on a tie") and the
"Stakes set: …" line are cut with an ellipsis at 375px, so the tie clause, the fact the bouts
line exists to show, is the part that disappears. This PR gives the bouts line a tap-open
detail with the full tie sentence, so the fact is readable. The other option is to let these
lines wrap, as the preparation line does. Should finished lines wrap, or keep the cut and
carry the detail?
