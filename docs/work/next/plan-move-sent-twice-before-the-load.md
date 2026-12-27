---
title: "A truth, a host's Make or a hidden source can be sent twice when its answer is lost"
order: 145
---

**What happens.** A player who owes several of one move (two truths, two Makes) sends one, it lands, and
its answer is lost. The form loads the table and clears once the count of moves done shows it landed
(`lib/plans/unansweredMove.svelte.ts`). If the load can't finish first (a closed socket, or a load slower
than the button's 3 s wait) the button frees over the filled form, with "Could not reach the server", and
a second tap is a second move: the same truth twice, the same rumor or new peer twice. Read from the code,
not run. Occasional: one bad connection and a second tap.

**Why.** These routes check only that the plan still owes one, under the plan's lock:

- `declare-truth` (`saDeclareTruthHandler`);
- `host-choice`, a rumor or a new peer (`hfHostChoiceInTx`);
- `hide-source` (`srHideSourceHandler`);
- `reveal-secret` (`saRevealSecretHandler`): the same asset again spends another reveal;
- the parting's die face, for a player holding both seats: `clSubmitRedelay` files each face under the next
  open seat, so the same tap again fills their second seat with it. The form clears the pick once the first
  is seen to be in, so this too needs the load to be late.

The other moves a plan can owe several of (`give-peer`, `break-self`, `break-target`, `break-resource`,
`mar-penalty`, `ask-question`) act on something the first one changed; they weren't checked one by one.

**One way.** A request id per move, as marginalia, secrets and posts already have
(`handler/move_requests.go`), made from the words and picks sent (`SavedText.sendKey` does this for one
box).
