---
title: "War panel: a failed read can throw away an older good answer and leave an error up"
order: 346
---

`MakeWarPanel.svelte` keeps the newest-sent answer of its own read with `inSendOrder` (`lib/handOff.ts`), which
counts a failure as an answer. When two reads are out, the newer fails and lands first, and then the older succeeds,
the older is dropped: the panel shows the war from before both, with an error, until the retry three seconds later.
Read from the code. It takes one dropped request while two are out.

`lib/newestRead.ts`, which the duel's panel uses, lets a failure leave older reads free to land. The war's read also
has to pass the hand-off (`endsWar`, `dropsClaims`) and drop answers from before a swap, so it can't move across as
it stands.
