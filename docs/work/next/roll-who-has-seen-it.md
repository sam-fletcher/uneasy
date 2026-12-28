---
title: "The server knows who has seen which roll"
order: 340
---

The server's part of [The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md) (owner, 2026-12-27). Read
"Who sees it, and when" first. Nothing here shows on screen. It waits for nothing, and merges on its own before
[roll-sheet](roll-sheet.md).

- **A table of player and roll,** not a "last seen" number: opening the newest roll must leave an older one unseen in
  the chat. The table starts empty and nothing reads it yet. The migration that marks old rolls as seen belongs to the
  branch that ships the sheet and the chat's line ([roll-sheet](roll-sheet.md)): a mark made here would miss every
  roll resolved between the two deploys.
- **Marking one seen:** a `PUT` beside the other markers (`/api/tables/{id}/seen/…`: laws, rumors, rankings and
  others). Seeing is not a move, so it goes in `move_routes.go` with them, ends no mute and posts nothing. It refuses
  a roll that hasn't resolved, and a repeat changes nothing.
- **The roll that waits for this player:** the game's newest resolved plan roll, leaving out a duel's final roll, with
  its dice; but only if this player hasn't seen that one and its plan is still resolving. Otherwise nothing. If it has
  been seen, an older unseen one is **not** offered: that would be one missed roll after another, which was rejected.
  - It needs an answer of its own. `GET /api/tables/{id}/rolls/active` gives an open roll first, so a festivity
    guest's missed roll would stay hidden while the next guest rolls.
- **Which rolls this player hasn't seen,** as a list of ids, for the chat's lines. Two kinds are left out. A duel's
  final roll never belongs there: it is created and resolved in one request (`handler/plan_propose_duel_bouts.go`) but
  does send `roll.resolved` and post its line, so it must be told apart by its plan. The Shake-Up's rolls stay out
  until [roll-sheet-shake-up](roll-sheet-shake-up.md) adds them: nothing would mark them seen before that.
- **How many dice, on the roll's post.** `EmitRollResolved` stores `roll_id`, `result`, `outcome` and
  `effective_difficulty`. Add two counts, the dice for the roll (the roller's and the aid) and the dice against it.
  The chat's hidden wording needs the first. Older posts need neither: their rolls will count as seen.
- **A decree's words as they stood at the roll.** A mar's amendments rewrite `law_text`, and the first text is then
  left only inside a log line. Keep a copy in `resolution_data` when the debate opens
  (`game/plan_propose_decree_data.go`), for a later look at the roll. A decree whose debate opened before this ships
  has no copy: use `law_text` while nobody has amended it, and the preparation line after.

**Done when** integration tests cover a player who missed two festivity rolls (offered the newest; nothing once it is
seen, and the older still in the list), a missed roll while the next is open, a duel's final roll, a Shake-Up roll (in
neither), a plan that closed, one player's mark leaving another's alone, and an amended decree that keeps its first
text.
