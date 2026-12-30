---
title: "A surrender claim's row state names no war, so the hand-off gate cannot hold a war's hide for it in every order"
order: 341
---

**Rare:** needs a take during a page load's reads, then the viewer's own take before the row state arrives.

Found fixing the bare war frame after a second spoils take (`warOnScreen` in
`lib/war/warGate.ts`). The row state `await_surrender_claim` carries only `claim_id`
(`handler/row_state.go`, `warConflictGate`), no `war_id`, so the gate's `holds`
test (`lib/sync/handOff.ts`) can tie it to a war only through a claim that war's list
still holds. The fix joins the claims of the panel's war and of the page's list,
which covers a take landing between the two reads. It does not cover the order
where the take lands between the page's row-state read and its list read, at load:
the page's list then lacks the claim too, nothing on the client knows the claim
was this war's, and the second claimant's take draws the war's area bare until
the row state arrives (as long as the socket lags the requests).

The clean fix is the server naming the war on that row state (`war_id` is already
an optional field of `RowState`, and `names()` in the gate already checks it).
That is a payload change a tab left open across a deploy still receives, and a
claim's row state must not then read as a cost. Checked with
`git grep -E "(rowState|row_state|RowState)\??\.war_id" frontend/src`: the
readers of the row state's `war_id` are `warsDraw` (`lib/war/warGate.ts`, for
`await_battle_cost` only: a claim's row state goes through its `claim_id`), `holds`
in `leftBy` and `names` (`lib/sync/handOff.ts`), and `refreshWars`
(`MainEventView.svelte`, matching the wars the list dropped). `waitingOn.ts` and
`peaceVoteLabel` do not read it (the label tests only the row state's `kind`; an
earlier version of this item named both, wrongly). `warsDraw` is the one to
keep apart: it tests `kind` first, so a claim's row state carrying a `war_id` would
not read as a cost there. `holds`, `names` and `refreshWars` compare the id with a
war's own, which is what a claim's row state naming its war is for.

Narrow in practice: it needs a first take inside the few hundred milliseconds of
the page's load reads, and the player's own take before that take's row state
arrives. To reproduce, hold the page's `/wars` read back until the first
claimant's take is in (the spec `step_handoff.spec.ts` "two claimants taking
their spoils" holds the panel's read instead).

**Not only the page's load, as read and not tried:** a wake or reconnect (`loadGameState`,
the resync) also reads the row state before the wars list, with the read ahead
(`readAhead`) sent after it, and reads it on every war hold (since 2026-12-29, whether or
not the old list held the claim), so the same gap looks possible there: a take landing
between the two reads leaves the list without the claim the row state names. The
spec above covers only the load.
