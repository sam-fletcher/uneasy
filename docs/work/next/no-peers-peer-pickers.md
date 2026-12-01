---
title: "A player with no peers: walk every step that picks a peer, and fix what breaks"
order: 99
---

A player always holds a main character, and the main character is a peer. So "no
peers at all" is the state between losing the main character with nothing to promote
and conscripting a new one (`ReplaceMainCharacterWithNewPeer`, `handler/assets.go`). The
replacement gate (`ComputeRowState`) waits for any resolving plan to end. So inside a
resolution, a player can be peerless while the plan's later steps still run.

Nobody has checked what those steps do with such a player. A step that defaults to the
player's main character, or assumes a peer to pick, would reach a picker with nothing in
it, or a server call with no target.

**Do:**

- Seed a player with no peers mid-resolution: `/api/dev/tables/{id}/assets` and the
  `drive-plan` skill. Walk every step that picks or names one of their peers. At least:
  - Propose Duel: the duellist, and a champion sent in their stead;
  - Clandestinely Liaise: the nominee;
  - Make Introductions;
  - Exchange Courtiers: the fair trade, from either seat;
  - Make Demands options that name a peer;
  - Host a Festivity: the peers who may join a retinue;
  - scene setup's "Who else is here";
  - the Shake-Up's takes and breaks.
- For each step, record what the server and the screen do: works, empty picker,
  refused, or error. Report it as a table.
- Fix what's small: an empty picker that needs a line saying why, or a server default
  that assumes a main character.
- File a question in `docs/work/questions/` for anything that needs a rule reading.
- Pin each fix with a test.

**Related:** `questions/conscript-during-resolution.md` asks whether a peerless player
may conscript while a plan is still resolving. Its answer may shrink this list, so read
it first if it's been answered.

**Suggested model:** Sonnet. Finding where a peer is assumed is open work.
