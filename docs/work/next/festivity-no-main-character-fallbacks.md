---
title: "Host a Festivity with no main character: grey out break-yourself, and refuse a duel nobody can stake"
order: 76
---

A guest or the host can lose their last peer during the event, for example by losing a festivity duel or
a guest's own "break yourself". The owner ruled (2026-12-01) that they get a new main character only once
the plan is over, so the event goes on with them peerless. Two things then break.

**1. "Break yourself" with no main character.**

- `hfFindMainCharacter` (`handler/plan_host_festivity_options.go`) errors "no main character found".
- A guest's own pick through `applyFestivityBreakSelf` gets a 400.
- The host's pick for an insisted mar gets a 500, "could not inspect host main character"
  (`handler/plan_host_festivity_routes.go`, around the insisted break-self route).
- `hfHostCanBreakSelf` has a comment saying the state is unreachable. It isn't.

Ruling: show the option greyed out, with the reason "no main character to break". This applies both in a
guest's own mar list and in the host's list for an insisted mar. The player picks another mar, and the
rumor mar is always there. Don't let the pick pass the way the "nothing left to tear" path does: that
would let the host skip a mar a guest insisted on.

**2. A duel challenge against a guest with nothing to stake.**

Propose Duel's stake step needs at least one asset (`handler/plan_propose_duel_setup.go`). A guest who
owns nothing can be challenged, by the host's make or by a guest's challenge (both go through
`hfOpenChallenge`). They can never answer, and the event stalls. Ruling: refuse the challenge, and show
the reason in the challenger's target picker. The server re-derives that nothing is left, as every
forfeit route does. If a challenger who owns nothing can reach the same stall, treat it the same way.

**Do:**

- Server: work out whether the player can "break yourself" from whether they have a live main character
  with an intact note. Refuse the pick with a 409 and the reason, never a 400 or 500. Do the same for the
  challenge target.
- Client: grey the option and show the reason, using the greyed-out `.unavailable` look in
  `docs/STYLE_GUIDE.md` (never bare `:disabled`). The options' availability should come from the server's festivity state, not be
  worked out again in the client.
- Fix the "unreachable" comment.
- Integration tests: a guest with no main character; a host with no main character facing an insisted
  mar; a challenge against a guest who owns nothing.

**Verify:** use the drive-plan skill, with `/api/dev/tables/{id}/assets` to strip a seat, and check at
375px:

- the guest without a main character choosing their mar;
- the host choosing an insisted mar while they have no main character;
- the host's challenge picker with a target who owns nothing;
- a watcher's view of each.

**Model:** Haiku. Every decision is made, and it follows the greyed-option pattern already in use.
