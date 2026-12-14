---
title: "When a stand-in writes text for the preparer's character, does the prompt say \"you\" to the stand-in?"
checked: "Design principle 9 (private): it separates choices and steps, which go to the winner, from facts about whose plan it is, which stay with the preparer; it says how to treat a stand-in's choices but nothing on how a prompt for typed text reads. Rulings, Make Demands: the 2026-12-06 Liaise-secret and hide-source rulings settle who can read what a stand-in writes, not what the prompt says. Decisions, \"Make Demands in the log\": the log prefix names the demander and the preparer's character, and leaves what a step creates on the board as the preparer's; it covers the log, not screen prompts. Decisions, round 16: a copy keeps the actor's own words, and a viewer-neutral twin of each \"you\" line was rejected as over-engineering. None of these says how a prompt for text the stand-in authors reads, so it is the owner's call."
---

Found in the "you" audit ([#383](https://github.com/sam-fletcher/uneasy/pull/383)). Where a stand-in *writes* something
that becomes the preparer's character's words, the prompt is second person to whoever is typing, which is the
stand-in. Nothing is wrong about who can read it. The question is whether "you" there should name the stand-in
(the author of the words) or the preparer (whose character speaks, and who owns what the step leaves on the board).

Cases (the Decree and Chronicle ones were rendered from the stand-in's seat; the Seek ones read from source):
- Seek Answers: "Your question" and "{Your/The} question for X" (`seek/AskQuestion.svelte:68,75,87`), "The truth you
  declare" (`seek/DeclareTruth.svelte:54`). The answerer is told "{preparer} asks:", which names the preparer, as the
  log does; that part is consistent and is not in question.
- Propose Decree: "Add your rider to the final law's text." (`decree/Addendum.svelte:64`), when the preparer is the
  signatory and the stand-in places the addendum for them. The signatory stays the preparer, so "your" there names
  the preparer, not the writer.
- Chronicle Histories: the actor's prompts "Summary (optional, you can expand in the chat)"
  (`histories/PickMake.svelte:152`) and "The scene stays open for you to play out" (`:171`). The line everyone else
  reads, "The scene stays open until {stand-in} wraps it", is tested and is not in question.

**Options.**
1. Keep "you" for the writer (the stand-in). It is the actor's own screen, and the watchers' copy keeps it by round 16.
   Simplest, and consistent with Spread Rumors' hide-source box, which already says "Only you and ravi can read it".
2. Name the preparer ("ravi's question", "Add ravi's rider") on the stand-in's screen only. Matches the fiction (the
   preparer's character speaks), but every such prompt then needs a stand-in twin, the kind round 16 rejected.

Recommendation: option 1 for Seek and Chronicle. For the Decree rider, option 2 is the better fit, because what the
step leaves on the board, the signatory, stays the preparer's (the log ruling's own principle). Writing the rider is
still a choice, so this is a lean, not a rule.
