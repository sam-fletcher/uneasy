---
title: "A surrender claim's row state names no war, so the hand-off gate cannot hold a war's hide for it in every order"
order: 341
---

Found fixing the bare war frame after a second spoils take (`warOnScreen` in
`lib/warGate.ts`). The row state `await_surrender_claim` carries only `claim_id`
(`handler/row_state.go`, `warConflictGate`), no `war_id`, so the gate's `holds`
test (`lib/handOff.ts`) can tie it to a war only through a claim that war's list
still holds. The fix joins the claims of the panel's war and of the page's list,
which covers a take landing between the two reads. It does not cover the order
where the take lands between the page's row-state read and its list read, at load:
the page's list then lacks the claim too, nothing on the client knows the claim
was this war's, and the second claimant's take draws the war's area bare until
the row state arrives (as long as the socket lags the requests).

The clean fix is the server naming the war on that row state (`war_id` is already
an optional field of `RowState`, and `names()` in the gate already checks it).
That is a payload change a tab left open across a deploy still receives, and
`rowState.war_id` is read elsewhere as "the war whose cost is owed"
(`waitingOn.ts`, `peaceVoteLabel`, `warsDraw`), so each reader needs checking
first: a claim's row state must not read as a cost.

Narrow in practice: it needs a first take inside the few hundred milliseconds of
the page's load reads, and the player's own take before that take's row state
arrives. To reproduce, hold the page's `/wars` read back until the first
claimant's take is in (the spec `step_handoff.spec.ts` "two claimants taking
their spoils" holds the panel's read instead).
