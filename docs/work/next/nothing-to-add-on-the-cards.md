---
title: "Scenes: say on a character's card that its player has nothing to add"
order: 40
---

The ruling, with its reasons and what lost: [Who the scene waits on](../../decisions/screen-anatomy/who-the-scene-waits-on.md),
"Who has nothing to add". Build from the board (canvas https://claude.ai/artifact/XP2fbtbPSvjGqpwFYJ3w5E): `SN1-01`, `SN1-11`, `SN1-21` and
`SN1-23` for the four seats, `SN1-35` once everyone has pressed, `SN1-36` and `SN1-37` after an @-mention, `SN2-02` for a long name.

- In `frontend/src/lib/components/SceneDetailsPanel.svelte`, a card whose player is in `turn.nothing_to_add` reads "Played by bob · nothing to add",
  in every viewer's screen, their own card included ("Played by you · nothing to add") and a watcher's copy.
- The line under "End the scene" ("bob and dan have nothing to add.") goes, with `doneNames`. End Scene still becomes the filled button as it does now.
- No server change: every player is sent the same row state, `nothing_to_add` included. `sitting_out` still draws nothing.
- **A long name stays whole, on the scene's cards only.** The card's header is a button, and `app.css` gives buttons `text-wrap: balance`, which is what
  splits the name. The note is drawn in `.owner-label`, a scoped style of the shared `AssetCardSelectable.svelte`: a rule for it in the scene panel does
  nothing, and changing it there reaches every other card (pickers, the Shake-Up, scene setup). So leave that file alone and put a block of the scene
  panel's own inside the `ownerNote` snippet: `display: block; text-wrap: wrap` around the whole note, and `white-space: nowrap` on "· nothing to add".
  Tried on the real screen: a 20-letter name stays on one line with the words under it, and a short one keeps its one line.
- Tests, in `SceneDetailsPanel.test.ts`: "names who has nothing to add only once everyone is finished, and never an empty line" asserts the opposite of
  the new ruling and is replaced. Cases: a press shows while `everyone_done` is false; a last speaker who hasn't pressed shows no words; a null `turn`
  draws no words; your own card; a watcher's copy; a player with two characters; no line under "End the scene" once everyone has pressed.
  `frontend/tests/e2e/scenes.spec.ts` looks for "bob has nothing to add." and changes with the line. Look at it at 375px with a 20-letter name.
- `docs/style/components/scenes.md` describes the line and the cards' "Played by …": update both. So does the comment at the top of the component for the cards.
