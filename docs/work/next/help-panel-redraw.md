---
title: "Redraw the Help panel: game not app, the app's own pieces, feedback unpinned"
order: 63
---

Ruled by the owner on 2026-12-03 and 2026-12-04 (private DECISIONS: "The Help panel"; the boards are
the private canvas's `r19help` page, row 1 `R19H-50`–`R19H-55`). One session, one writer:
`HelpContent.svelte` (and `app.css` for the two tokens). It replaces `help-panel-polish` and
`help-dice-fills`.

**The two rules behind it.** Help explains the game, not the app: no sentence tells a player what a
button or mark on screen does (notification marks, player chips, chat and the podium button explain
themselves). And Help's examples are the app's own components fed made-up data, never drawings of them;
made-up players are "Alice" and "Bob" beside "You".

**Whole panel**

- **Height unchanged.** `.help`'s height rule stays as it is; Help never fills more of its column.
- **24px (`--space-5`) between the tab buttons and the first line of text.** Today it is cramped.
- **Feedback unpinned.** `.help-footer` moves inside the scrolling `.body`, after each tab's content: a
  divider line above it, then one row with "Something confusing or broken?" at the left, wrapping onto
  two lines, and **"Send feedback" as the main (filled) button** at the right (today `secondary`).
  It still calls `onFeedback`.

**Goal** — keep the first two paragraphs. Then "Play at any pace:" in plain text above the two boxes
(In real time / Play by post, as built). Nothing after the boxes: delete the chat paragraph,
"Either pace works…" and "Profile → Notifications sets…". (The notifications nudge moves to your own
retinue: `retinue-own-reminders-row`.)

**Public Record**

- The timeline figure narrows from 150px to 100px.
- It draws the record's own marks: an engrailed line with the podium (`LogMark` "ranking", as
  `PublicRecord.svelte` draws it) between rows 4|5, 8|9 and 12|13, and the Shake-Up mark.
- This supersedes the comment's older ruling that the podium didn't read at this scale; the owner asked
  for it.
- The words beside it, the owner's:
  - "This is the Public Record, the game's timeline after the Prologue. It will fill up with events as
    you play, and your laws and rumors will be added alongside it."
  - "We step down it row by row, setting a scene on each and preparing plans that resolve on later rows."
  - "Rankings change at each [podium mark] and in the Shake-Up, the game's last act."

**Rankings**

- Delete the player-row figure and the rank-strip figure.
- Keep the first paragraph. The second becomes: "The relevant rank sets the difficulty for dice rolls
  for plans (both when attempting them and when defending against them)."
- Delete the paragraph on when ranks change: Public Record and Plans say it.
- Under it, `DifficultyPiece` fed a made-up `DifficultyView`: You, Power rank **2**, the difficulty
  counted from the easy end (difficulty 2). Then, in secondary text: "Your Power rank is 2, so a Power
  plan you attempt has difficulty 2."
- Not rank 3: attempting and defending both give 3 there, which hides that they count from opposite
  ends.
- No "status" and no "tap the podium" line.

**Plans**

- "Twelve plans, in three categories. Each blends roleplaying with a dice roll, and resolves a few rows
  after you prepare it."
- "The higher your rank in a category, the easier its plans are to attempt, and to defend against."
- "Each plan you prepare gains you a rank in its category when the ranks update, but a player who
  prepares a plan listed higher can still climb past you." This agrees with `PrepareHelp.svelte`.
- The plan grid's cells are only as tall as their words (drop the 48px minimum).

**Assets**

- The four types as one line each: icon, the type in small capitals, then a short description.
  - Holding: "Land and buildings."
  - Peer: "The people of the court."
  - Artifact: "Trinkets, relics, other objects."
  - Resource: "Materials, traditions, logistics."
- Keep the two marginalia paragraphs.
- Under "Example", **one** shut asset card, drawn by the app's own asset card component: a peer, your
  main character, leveraged, with one known secret, two hidden, three marginalia.
- Below the card, a legend of its marks in the card's own order (star, leveraged die, eye, crossed eye,
  marginalia count), then the two that sit inside a card (crown, tear).
- The second example asset goes.
- It still scrolls; that's accepted.

**Dice**

- Two paragraphs:
  - "Some plans will require rolling dice — two to start, plus one for each asset you leverage. Other
    players can leverage their own assets to aid or interfere."
  - "The difficulty is how many distinct faces you need to succeed (a Make). Fewer is a failure
    (a Mar)."
- No difficulty piece here.
- Under "Example", the words come before the dice: "Alice aided You with one die. Bob interfered with
  two: Bob's 4 cancels your 4, and Bob's 5 matches nothing. That leaves a 1 and a 6: two distinct faces,
  one short of difficulty 3."
  - Each name is in its player's colour. "You" is in your colour, purple in the example.
- Then the roll's own pieces: `DieTile` under For (your 4, cancelled; your 1; Alice's 6) and Against
  (Bob's 4 and 5, both plain, as the live roll draws an interfering die). Then the finished roll's line,
  "Rolled Mar · 2 distinct faces, difficulty 3", as `DiceRollPanel` writes it.
- **Dice are standardised:** a die that's a game piece is always `DieTile`; pips belong only to the dice
  icon. So delete the pip SVG, `pips()`, `dieFill` and the `.w-aid` / `.w-int` colours.
- Delete `--color-chip-green-bg`, `--color-chip-red-bg` and the "Two tinted fills, left over" block in
  `app.css` (with `--green-950` and `--red-950` if nothing else uses them).

**Check at 375×812**, each tab scrolled to its end so the feedback row shows. The Rankings and Dice
examples must read without the words around them being wrong, and no "status" may appear anywhere in
Help (`grep -i status HelpContent.svelte`). Help's unit tests change with the words.

**Model:** Sonnet.
