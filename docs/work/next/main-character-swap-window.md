---
title: "Changing main character: only in scenes and plan preparation, and the picker warns"
order: 64
---

**Build from** the private canvas, page `r13` ("Round 13 · out of turn"), row 2:
`R13-20-star-between` (outside the window) and `R13-21-star-in-scene` (the picker). `R13-22`
lost. The rulings are in the private decisions file, "Screen anatomy" → "Out-of-turn actions"
(2026-11-30), and the private rulings file, Assets and main characters.

Today the retinue's outline star swaps a main character at any moment, during a plan's resolution
included, and the tear picker never says that tearing the last note destroys the old one.

- **The window, as an allowlist of row states:** a turn's scene being set or played
  (`RowStateSceneSetting`, `RowStateSceneActive`, follow scenes included) and the plan step after
  it (`RowStatePostSceneAction`), in the Main Event, for any player. Every other state is closed,
  and so is any state added later: list the open ones, never the closed ones. `UpdateAsset`
  (`handler/assets.go`) refuses a promote that replaces a main character outside it with a 409.
- **The forced replacement is untouched:** a player with no main character
  (`RowStateAwaitMainCharacterChoice`, `MainCharacterChoicePanel`) still picks through the same
  route, so the gate applies only when there is an old main character to tear.
- **Refuse a demote** (`is_main_character: false`) on that route. The UI never sends one; through
  the API it left a player with none, and the replacement gate then let them pick any peer with
  no tear.
- **Outside the window, the star is still tappable** and shows one line instead of the picker:
  "You can change main character during scenes and plan preparation." The same line whatever is
  under way.
- **The picker** says the former main character is broken ("tap the note to tear"), and when the
  note is their last, a red line: "This is the last note on *X*: tearing it destroys them."

Verify at 375px: a swap in a scene, a refused swap during a plan's resolution (the line), a
last-note swap (the warning), and the forced replacement still working.

**Model:** Sonnet.
