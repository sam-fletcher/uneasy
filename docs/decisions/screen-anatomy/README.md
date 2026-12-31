# Screen anatomy

Ruled by the owner on 2026-11-08, in an interview that began from three complaints: the header's second row, the Waiting On bar, and the play area during plan resolution. **Built** in the redesign pieces, PRs #75 to #163 (2026-11-11 to 2026-11-30): the two-row header, the Waiting On bar, the rail and the chat strip are gone. Blocks ruled later say where they were built.

One file per block, in the order they were ruled.

**One home per meaning.** A block here holds the owner's ruling: what was chosen, including any pace, size or colour the owner chose, its reason and the alternatives that lost. [docs/style/](../../style/) and the [style guide](../../STYLE_GUIDE.md) hold how it is built, and cite the block for the owner's values rather than restating them. Where a block mentions a value it didn't itself choose, it links to docs/style/ instead of restating it. Two copies drift apart: the clock's colours were once written six ways. A ruling's text stays as ruled; a later change gets a dated note beside it. When a block and the code disagree, the code says what's built; if the code departs from the ruling, file a question in [docs/work/questions/](../../work/questions/) rather than editing either. A code comment citing `DECISIONS "<block>"` or `DECISIONS, Screen anatomy, "<block>"` means the file of that name here.

Paths starting `archive/` or `design/`, and a bracketed source such as `[PLANNING]`, name files in the owner's private folder (`adr/archive/`, `design/`), not in this repo. The rules files and the rulebook are private too: the private `CLAUDE.md` above the main checkout says where they are.

## Which block to read

- Adding a line that restates a fact shown elsewhere, or ordering a screen → [What the screen answers](what-the-screen-answers.md)
- Touching the title bar, the player row's place, the step heading as the current ask, or the waiting glyph → [The header](the-header.md)
- Changing what a table's title says in the Main Event, or adding a row state → [The title names the row's step (owner, 2026-12-25)](the-title-names-the-rows-step.md)
- Touching the three panes, the tab bar, where wars or Tones live, or which tab the table opens on → [Panes and tabs](panes-and-tabs.md)
- Adding a mark, dot or count to a tab or the chrome → [Attention](attention.md)
- Changing how a plan's steps, finished steps or the roll sit in Play → [The play area](the-play-area.md)
- Choosing a font size, gap, radius, border, fill, surface shade or column width; the 360px floor; the 8px gutter → [Foundations](foundations.md)
- Choosing any colour, a player colour, gold, red, or a text or border shade → [Colour](colour.md)
- Drawing a player shape, the waiting clock, the main button, a die's edge, or the selected look → [Pieces](pieces.md)
- Touching the player row's scrolling, the step list, a roll's dice groups, or a war's name, sides, joining or band → [Play tab](play-tab.md)
- Touching the record's sub-tabs, Events lines, a delayed newcomer's arrival, laws, rumors, treaties, the chat header, Tones, feed dividers, the message box, or war's mark → [Public Record and Chat](public-record-and-chat.md)
- Touching the 744px or 1112px layouts, column names and their marks, or sheets at those widths → [Columns](columns.md)
- Touching the profile page or its table rows; deciding where a main button goes → [Profile page](profile-page.md)
- Touching a step's sub-headings, field labels, copy, set pieces, quoted player text, preparation line, step heading, inline names or disclosures → [Inside a step](inside-a-step.md)
- Touching the lobby, the Prologue's stages, the Shake-Up, the ending vote or the end screen → [Screens outside a plan](screens-outside-a-plan.md)
- Drawing a pick someone else made, a typed answer, or an event in the game → [Someone else's pick](someone-elses-pick.md)
- Touching plan preparation: the plan rows, delay words, the rank mark, projected rankings, what moves when a row opens, or a preparation form's labels, hints, notes and boxes → [Preparing a plan](preparing-a-plan.md)
- Touching Propose Duel's bouts → [The duel's bouts](the-duels-bouts.md)
- A finished step's line that doesn't fit → [Finished lines that run long](finished-lines-that-run-long.md)
- Joining a war under way, or changing main character outside your turn → [Out-of-turn actions: joining a war, changing main character](out-of-turn-actions-joining-a-war-changing-main-character.md)
- A step several players owe at once, a watcher's copy, or handing off → [Several players acting](several-players-acting.md)
- Adding a notification mark (red badge, blue dot) or the at-risk triangle → [Marks](marks.md)
- Touching the podium button or the rankings sheet → [Rankings](rankings.md)
- Touching the asset creation form or the asset card → [Assets: the creation form and one asset card](assets-the-creation-form-and-one-asset-card.md)
- Touching the update banner, the connection warning, unread dots, or chat's "N new" divider → [The shell and the unread dots](the-shell-and-the-unread-dots.md)
- Showing a plan's difficulty, or any order the book gives by status → [Difficulty without "status"](difficulty-without-status.md)
- Touching the Shake-Up's reaction or pay-or-abandon screens → [Reacting to a Shake-Up spend](reacting-to-a-shake-up-spend.md)
- Touching the Help sheet: what it explains, its tabs and examples → [The Help panel](the-help-panel.md)
- A button for a done state that can still be undone ("Ready ✓") → [Done, but you can still change it](done-but-you-can-still-change-it.md)
- Choosing a button's look → [The square buttons](the-square-buttons.md)
- Touching the secret field, its who-can-read line, or Spread Rumors' hide-the-source box → [Writing a secret](writing-a-secret.md)
- Explaining a game concept on the screen where it's met: the "?" marks that open Help → [Concepts where they're met](concepts-where-theyre-met.md)
- Marking a changed asset on the retinue chip, shut card or changed line → [The blue dot on changed assets](the-blue-dot-on-changed-assets.md)
- Touching scene setup: scene ideas, the reroll, the situation field, the started scene, the record line → [Setting a scene: prompts and suggestions](setting-a-scene-prompts-and-suggestions.md)
- Touching the Prologue's tile grid → [The Prologue's tile grids (owner, 2026-12-07)](the-prologues-tile-grids.md)
- Touching how a shared tone is shown or raised → [Shared tones (owner, 2026-12-07)](shared-tones.md)
- The gap between a shape and its name, chip widths, or the title bar's edge → [Tighter names and the title bar's edge (owner, 2026-12-11)](tighter-names-and-the-title-bars-edge.md)
- The title bar's and player row's width on a wide window, or centring the chips → [The header as wide as the columns, and the chips centred (owner, 2026-12-11)](the-header-as-wide-as-the-columns-and-the-chips-centred.md)
- Showing a Prologue claim's gain or the track board after a claim → [Prologue score updates (owner, 2026-12-11)](prologue-score-updates.md)
- Animating anything → [Motion (owner, 2026-12-11)](motion.md)
- A pressable asset name and the peek card it opens → [Asset peeks (owner, 2026-12-11)](asset-peeks.md)
- A plan's short summary: the preparation page's "About this plan" row and the card a plan's name opens in Help → [Plan summaries (owner, 2026-12-15)](plan-summaries.md)
- The "Laws, rumors and tones" link beside a writing field → [Laws, rumors and tones while writing (owner, 2026-12-12)](laws-rumors-and-tones-while-writing.md)
- Where any button that makes or declines a move sits in Play, and the line under it → [A Play step's final main button is centred (owner, 2026-12-12, amended 2026-12-24)](a-play-steps-final-main-button-is-centred.md)
- Showing Seek Answers' truths on the Public Record → [Seek Answers' truths join the Rumors tab (owner, 2026-12-13)](seek-answers-truths-join-the-rumors-tab.md)
- Touching a Prologue claim's step order, step titles or opening sentence; a new asset's name placeholder; the headings and "?" on the Public Record's tabs; the Prologue's row; or any words saying what laws and rumors are, Help's included → [Laws and rumors explained (owner, 2026-12-15)](laws-and-rumors-explained.md)
- Showing that a Make Demands winner has taken over part of someone else's plan: the demand's finished line, the who-line's red words, the red hand and its card → [A demand on someone else's plan (owner, 2026-12-19)](a-demand-on-someone-elses-plan.md)
- Who a scene waits on, "Nothing to add" and who sees that a player pressed it, sitting out, the buttons to the chat, or ending the scene → [Who the scene waits on (owner, 2026-12-22)](who-the-scene-waits-on.md)
- Adding a kind of entry to the Laws or Rumors tab, its author line and row, or its Edit button → [Who, when and editing on the record (owner, 2026-12-25)](who-when-and-editing-on-the-record.md)
- A roll's result: the sheet it lands in, who sees it and when, how the dice fall, or its line in the chat → [The roll's sheet (owner, 2026-12-27)](the-rolls-sheet.md)
- What these rulings left open: a one-line war entry cost, the animation pass → [Still open](still-open.md)
