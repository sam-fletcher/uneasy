---
title: "Redesign: the duel's bouts become two columns under a VS"
order: 60
---

**Build from** the private canvas, page `r11` ("Round 11 · the duel's bouts"), row 3:
`R11VsRespond`, `R11VsDeclare`, `R11VsWatch`, `R11VsFinal` and `R11VsExplain`, plus `R11After`
(row 1) for the finished line. Rows 0–2 are the first pass, which lost. The rulings are in the
private decisions file, "Screen anatomy" → "The duel's bouts" (2026-11-29). Where the boards and
the rulings differ, the rulings win.

Rewrites `components/plans/duel/BoutsPhase.svelte`. Everything it needs is already in
`duel-state` (`DuelStake`, `DuelBout`), so this is client-only.

- **Two columns under a VS.** The preparer on the left and the opponent on the right, for every
  viewer, each name centred over its column, a deep-gold "VS" between. No "rolls for the plan /
  against it". One CSS grid holds the whole block, so a row's two cells are always the same height
  and the sub-headings line up. Each asset cell is sized for two lines of name (clamp at two);
  the die sits at the cell's inner edge so a bout's two dice face each other across the gap.
- **"Bout N of M"** above the VS; under each name, the score in words ("4 dice won",
  "no dice won"), counting the set-aside dice a later bout claimed.
- **Played** (faint, centred), once a bout has resolved: one row per bout in order, each side's
  asset with its die at 32px and WON / LOST / TIED under it. A small ↑ or ↓ before the word marks
  the die that opened the bout. No separate list of bouts played.
- **Remaining** (faint, centred): each side's stakes still in play. Yours are cards you tap; the
  opponent's are plain rows with the hidden die, or, for the stake that opened the current bout,
  an arrow in place of the face. A picked card in a half-width column shows the 2px bright-gold
  border **without the tick** (full-width cards keep it): add that as an option on the shared card.
- **No won pile and no tray.** Drop the "Set aside" tray and the "dice won for pool /
  interference" rows. A die is drawn once.
- **A die's colour is its state**, on this screen only: white edge in play, green won, red lost,
  grey tied, the same colour on the word under it. `DieTile` takes an owner colour today; give it
  a state variant rather than a second component.
- **Step text, directly above the button.** Answering: "hal calls ↑ higher with *The Gilt
  Psalter*." Opening a bout: "Open with one of your assets, and call whether its die is higher or
  lower than the one it faces.", then Higher / Lower. While tied dice wait, add "The winner also
  takes the two tied dice." On the last bout, "This is the last bout. If it ties, its dice are
  lost." in secondary. A watcher reads the call sentence ending "ivy answers." and no button.
  The info notice and the "Your die against your opponent's" field label go.
- **"How a bout works"**, a shut explainer row beside "What can happen?", with this copy (the
  owner's wording):
  - (no heading) "You take turns starting each bout. When you start a bout, you stake one of
    your assets and declare if you think its die will be higher or lower than your opponent's
    choice. The opponent then responds with their own choice of asset."
  - **Winning a bout** — "Both dice are shown. If you were right, you win and take both dice for
    later."
  - **Ties** — "If both dice are equal, they're set aside. The winner of the next bout takes all
    of those dice too. If the last bout ties, the dice are lost."
  - **The End** — "When either player runs out of assets, the bouts end. The preparer rolls for
    a Make with the dice they won, and the opponent's won dice interfere with the roll."
- **A finished line** in the step's facts once the bouts end, above the roll's line:
  "Bouts: hal won 2 dice, ivy won 4, 2 lost on a tie" (leave out the tie clause when none were
  lost).

Verify at 375px with `cmd/plandriver setup propose_duel` and the `drive-plan` skill, as the
declarer, the responder and a third player watching: a first bout, a tie followed by a claimed
tie, a long asset name on each side, uneven stake counts (one column runs out of rows first),
and the last bout tying. Forcing a tie takes `POST /api/dev/force-roll` or reading the hidden
dice from `duel-state` as each player.
