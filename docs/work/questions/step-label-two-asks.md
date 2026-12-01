---
title: "When one wait holds two different asks, the heading names what they share"
---

The heading is one phrase for everyone the game waits on. Usually that is one ask. In two places the server's
single wait covers two different asks at once, one for each of two people it names, and a phrase for either ask would
tell the other person to do the wrong thing. (A round-12 ruling took the other two away: the game waits on one step at
a time, so Propose Decree's debate and Seek Answers' question each name one ask. They read "state the decree" and
"answer the question".) Each of these is named for what the two asks share, never for one of them:

| plan | the two asks | when only one is open | when both are |
|---|---|---|---|
| Make Introductions, a mar | the actor settles each newcomer's fate; a recipient or author writes a newcomer's marginalia | "settle each newcomer" / "describe a newcomer" | **"the newcomers"** |
| Spread Propaganda's counter-propaganda, Host Festivity | (these already read this way) | | "counter-propaganda", "the festivity" |

So a player reads, for example, "Your move — the newcomers" whether they settle a newcomer's fate or write a
newcomer's marginalia, and the panel under it shows each their own controls. The cost is that the heading is vaguer
for those states than for any one-ask step. The plan's own function decides which state it is from its data and the
server's acting set (`lib/plans/stepLabels/make_introductions.ts`), and a test holds
each state.

- **Keep the shared names** (what is there now). One phrase, true for everyone it names, and the same rule in every
  plan.
- **Keep the one-ask phrase and restore a line for the viewer it is wrong for.** The heading would say "settle each
  newcomer" to the writer, with a line under it to correct it. Each
  heading then reads sharply, but it is wrong at the top of the screen for one of the two people it names, and the
  correction depends on a line that has to stay in each panel.
- **Split by who is looking:** the actor sees "settle each newcomer", the writer "describe a newcomer". Each reader gets
  their own task, but the page's heading and a watcher's would then disagree about the step, which is what the
  registered label function avoids (the same call feeds both).

If you would rather another wording for the shared name, it is one line in its file.
