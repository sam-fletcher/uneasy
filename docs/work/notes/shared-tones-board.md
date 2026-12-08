# Shared tones board

A design board, run with the owner in one session on 2026-12-07. Its rulings are in the private
files (RULINGS "Lobby and table setup", DECISIONS "Shared tones"), and its canvas is listed in the
private design README.

## What was decided

- Each player keeps their own tone for each topic, and the tile shows the strictest. Others can
  only raise a tile. Only the player who raised it can lower it.
- Tones still lock when the Main Event begins, and no topic can be added after that (owner: both
  stay as they are).
- Someone else's tile wears a floor arrow, and the key explains it in the owner's words. The lede
  is unchanged.
- Rejected along the way: coloured edges for yours and theirs, a lock, an up chevron, and bars
  for the levels left. The reasons are in the decisions file.

## For the build

One item: `next/shared-tones-raise-only.md`. The coordinator's review sent the first draft back.
The item now settles what the first draft left open:
- what coming back down to the floor stores: it clears your own setting;
- that no low setting is refused;
- how floors stay fresh when the tile doesn't change: a broadcast on every own-setting change,
  then a per-viewer fetch;
- the transaction and its lock;
- the per-viewer view in the state bundle as well as the tone list;
- the echo filter;
- when the arrow shows;
- the migration of mid-setup games: each old tone is copied into every seated player's own
  setting. The owner chose this as long as it stays cheap, and otherwise nothing is migrated.
