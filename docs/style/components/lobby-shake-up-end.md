# The lobby, the Shake-Up, the ending vote and the end

Four files (`phases/LobbyView`, `phases/ShakeUpView`, `phases/EndedView` and
`EndgameVotePanel`) were built to the Round 8 boards from the [shared pieces](README.md), so
they hold almost no recipes of their own. What they decide:

- **One heading per screen, and the page draws it.** The who-line and the step
  heading above the play area come from the `waitingOn` state: "Gather the table"
  under "Waiting on 1 more player", then "Start the Prologue"; "Roll for tokens",
  "Spend a token", "React to the choice", "Pay or abandon the choice"; "How will the game
  end?" (the Main Event's own heading, above the vote); and "Final standings" with
  **no** who-line, because the game waits on nobody (`stepHeading` returns a heading
  with `alone` set when there is a step label and no one owed). Nothing inside draws
  a deep-gold 18px line of its own: the lobby's "The table" and "While you wait" and
  the Shake-Up's "Token pools", THE CHOICE, CHANGE THE COST and THE EXTRA COST are 12px sub-headings. A test fails an 18px heading in
  any of the four files.
- **Say it once.** Cover the title bar and the heading: the vote has no "Still
  waiting on" line, the Shake-Up no "Your tokens: N" (the pools show it) and the act
  track no step word.
- **The page's heading and its content share a left edge.** `.phase-heading` is 8px
  from the sides for every phase the page heads (lobby, Prologue, Shake-Up, end), and
  each of those views pads its content 8px, with 24px above the first block. The Main
  Event draws its own heading inside its own 8px padding, so the ending vote, which
  sits in it, has no side padding of its own and shares that heading's edge. That is
  the one screen gutter: see ["Layout widths"](../layout-widths.md).
- **A screen is ordered by its decision.** The Shake-Up runs the act track, then its one
  explainer, "About the Shake-Up" (shut, with "What can happen?" as a sub-heading inside it),
  then the step with its main button ("Reacting to a Shake-Up spend" in
  [screen anatomy](../../decisions/screen-anatomy/reacting-to-a-shake-up-spend.md)).
  The step's token rows: the roll lists the pools as counts; choosing and reacting draw TOKENS FOR
  <act> as pips, so the 1-token cost shows as a going pip on the chooser's row. The lobby's one sentence and its buttons
  come before the table and the optional things.
- **Steps are set out by their gaps.** The open spend, the announce form, the ending
  vote and the standings have no outline and no fill. Sections sit 24px apart and a
  section's own parts 8–12px. An outline appears only on what can be pressed
  (buttons, chips, an input) and on game pieces (asset cards, a
  note to tear).
- **A vote is chips.** The ending's two endings and the Shake-Up's options and
  titles are `<Chip>`s; the one picked is the bright gold border and nothing
  else. A choice that needs a paragraph keeps the chip short and puts the
  paragraph under it as plain text, tied to the chip with `aria-describedby`
  (the ending vote), because a chip with three lines in it stops being a pill.
- **A note to tear is a piece you pick.** Choosing a marginalia to break is the
  game-piece selected state on an `.m-tile` button: the bright gold border (the
  second pixel an inset shadow, so picking never moves it) and the success tick
  in bright gold.
- **The marginalia that carries a claimed title is picked the same way, then worded.** When
  the peer has no free slot, the settled cost asks which of its marginalia carries
  the title: the same `.m-tile` pieces (only intact ones with no title), then a field under
  them holding the title first and then the picked one's words ("The Spymaster — Proud to a fault"), with the 160 limit said in words,
  headed with the title's name ("Marginalia to carry The Spymaster"). It
  sits above Commit or Pay, which wait on it; Abandon never does (owner, 2026-12-15, RULINGS,
  Shake-Up). The logic is `lib/shakeUp/shakeUpTitle.ts`. The moment the claim lands (the server titles
  the marginalia a beat before the spend's refetch shows it committed) the picker stays exactly as
  it was, the buttons wait, and no notice says the pick was lost: the spend's own title on the
  picked marginalia means success. A cleared field says why Commit waits.
- **Buttons that act on the spot have no main one.** Raise, Lower and Let it
  stand each do their work when pressed, so all three are secondary buttons on one
  line, stretched to one height. Their labels never change (a pressed "Let it stand" greys
  instead of becoming "You let it stand", which wraps at 109px and grows the row). The
  main button is for the step's committing action (Announce, Commit, Pay, or
  Abandon when it is the only way on). The Lower button at the cost floor is
  `aria-disabled`, which greys it and leaves it pressable to say why. **What a reaction
  costs is said once, above the buttons:** each token a reactor spends moves the cost by
  one (ADR-008 §1: any number of tokens, one step each, none refunded), so the choice's
  price is stated before the choice. The announce line says the same ("each raising or
  lowering the cost by one"), not "by one" alone, which reads as a cap.
- **A cost to weigh is a notice.** A raised cost is a warning `Notice`, a forced
  abandonment a danger one, and the floor's reason a live warning one: a mark and
  coloured words, never a tinted strip.
- **The token pools are `TableRoster`.** One line per player in turn order, the
  count as `trailing`, and the clock on whoever the game is waiting on (the same
  set the player row marks), so there are no player-coloured pills with a count.
  Names are body size, as the boards draw them.
- **The acts are a track, not three boxes.** Esteem, Knowledge and Power sit on a
  line; the one in play is deep gold with a 2px gold line under it, a finished act is
  faint with a tick after it (so "done" doesn't rest on colour), and the ones to come
  are plain. The track names no step: the heading says it.
- **Inviting is a button by the lobby's sentence, filled while it's the host's
  next move.** A host alone gets a filled "Invite friends" with Start Prologue
  greyed beside it; once someone joins, Start is filled and Invite is the
  secondary; a guest gets the secondary. It shares the table's join link (the
  share sheet on a phone, a copy elsewhere, "Link copied." in the success
  colour). Under it, "Or tell them the code ABC234." in small secondary text,
  the code in mono, for reading aloud. It replaced the roster's dashed "invite
  chair" (2026-12-04), a control drawn like no other and quieter than the greyed
  Start above it.
- **The end is the Prologue's recap.** `EndedView` is one line of thanks and
  `shared/StandingsRecap` with the final board: every player at their real place, the
  dummies' ranks empty, nothing sorted by total and nothing renumbered. The at-risk
  badge leaves the player chips once the game has ended (the page passes no counts),
  because nothing can be broken after that.

`lobbyShakeupEnd.test.ts` checks what these emit and that none of them draws a
box; `tests/e2e/shake_up.spec.ts`, `ending_vote.spec.ts` and `lobby_invite.spec.ts`
read the painted result.
