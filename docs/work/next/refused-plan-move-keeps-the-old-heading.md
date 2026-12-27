---
title: "A refused plan move can leave \"Your move\" over a step with no form"
order: 333
---

**Occasional:** one bad connection can both lose an answer and leave the socket
silent.

**What the player sees:** the heading still says it is their move (seen: "Your
move. Amend the law") with no form under it, and nothing to tap.

**When:** the page missed a move (its own answer was lost after it landed, or it
was taken on another device) and its socket is bringing nothing. The player
taps again, the server turns it down, and the form goes but the heading stays.

**How it clears:** by itself, when the socket reconnects. A review of PR 627
measured about 1 s after the socket closes, and about 51 s if the connection is
silently dead (`HEARTBEAT_SILENCE_MS` in `frontend/src/lib/ws.ts`). A reload
clears it too.

**Cause:** a refusal that isn't a casting call (`canCast` in
`frontend/src/lib/api/casting.ts` reloads the whole table) asks for
`refreshPlans` (`frontend/src/routes/table/[id]/+page.svelte`), which reads the
plans, assets and tokens again but not the row state. The heading and the Waiting
On bar are drawn from the row state.

**Seen** only on Propose Decree's amendment. Other refused plan moves go through
the same function and have not been tried: the other decree steps (council,
debate, enact, addendum), Make Demands' draft, counter-demand and retarget,
Re-aim's bad pick, Make Introductions' steps and Make War's forms
(`rereadAfterRefusal`).

`propose_decree_lost_answer.spec.ts` and `propose_decree_refusals.spec.ts` both
build the state (a page that hears no live events) and check the form goes, not
the heading.

**Done when** a refused plan move leaves the heading, the Waiting On bar and the
form agreeing with no help from the socket, and a spec on a deaf page checks the
heading.
