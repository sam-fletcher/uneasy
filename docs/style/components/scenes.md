# Scenes

Scene setup (`SceneSetupForm.svelte`) and the scene's panel (`SceneDetailsPanel.svelte`)
are the Play pane's two scene steps. They were never mocked up, so they apply the rules
above as written; the questions those rules left open are in `docs/work/questions/`. The page
draws the step's heading above both ("Your move" or "Waiting on otto" over "Set the scene", "The
scene"), so neither draws one.

- **A small heading, then words, not a panel.** Scene idea, Where, When, Who else is here, The
  situation, At and With are each the step sub-heading (`.choices-header`
  from `planPanel.css`: 12px, capitals, letter-spaced, deep gold; see ["Play steps"](play-steps.md)) with the
  group's content under it. Neither scene file restyles it. A field's own prompt, where one is
  written, is the 14px secondary label (`.picker-label`). Setting a scene draws none (its fields
  carry theirs as an `aria-label` and a placeholder); the ending's summary draws one, "A summary
  for the Public Record". There is no box, wash or rule around any of
  it; the step gap (16px) separates the groups and 8px separates a sub-heading from what it heads.
- **Controls come from the recipes.** The six durations are compact `Chip`s (three to a line
  on a phone, wrapping without a width query); a place and a time can also be typed, in
  a 44px field on the raised surface with the control border and 16px type. A typed place
  and a picked holding are alternatives, as are a typed time and a chip: choosing one clears
  the other, and the picked card or chip is the only thing that wears the selected border.
  Holdings and peers are the shared asset cards. Setup's one main button is "Begin Scene"
  (greyed until a place, a time and a situation are chosen). A started scene's buttons are below.
  A peer is never claimed in the play area: see the chat's speaker list, below.
- **The started scene is a sentence of cards, centred** (`SceneDetailsPanel.svelte`): the time
  (*Days later*, or "Meanwhile" for Simultaneous, or the typed note as written) in deep gold
  italic at the step heading's size (`--text-heading`; the owner ruled that the scale gains no step), then AT and
  the place's card (a typed place has no card: its name, plain, since italics mean an asset), WITH and the cards of those present (the focus
  player's main character first), then the setter's line and the situation, which are
  `plans/shared/QuotedText.svelte` ("ALICE SETS THE SCENE", the name in their colour). Each card
  says "Played by …", or "Not claimed in chat yet" for a peer nobody plays; once somebody has sat
  out and no player without a character still owes an answer, that reads "Nobody is playing them"
  (DECISIONS, "Who the scene waits on"). A card whose player has pressed "Nothing to add" adds
  "· nothing to add" to its line, as each press happens, on every screen (DECISIONS, "Who has
  nothing to add"): lower case, the same grey as "Played by", the name alone in colour, no tick.
  The note is a block of its own, so a long name stays whole and "· nothing to add" drops to a
  second line (`SceneDetailsPanel.svelte`, `.played-note` and `.nothing`); a short name keeps one
  line. A press's words go when the press ends. A player who merely spoke last has none. A scene with no
  situation (one begun before it was asked for) draws no setter line; if it has the prompt it was
  set with, that stands in the situation's place, centred the same way ("THE PROMPT"). The
  time's italic is the one italic that is not an asset's name, by the owner's ruling
  (`inlineText.test.ts` lists it).
- **Below the situation, the viewer's own buttons** (who is waited on and why: decisions, "Who
  the scene waits on"). **A filled button means it is the viewer's move**; otherwise every one is
  an outline.
  - A player with a character in the scene: "Reply in chat" and "Nothing to add" on one line,
    neither label wrapping, over "alice decides when the scene ends." (14px secondary).
  - A player without one, while a character is free: "Claim a character" (opens the chat with the
    speaker list showing) and "Sit this one out".
  - Pressed, the second button is the green outline with "✓ (tap to undo)"
    (`shared/doneButton.css`) on a line of its own. A press waits for its reply before another is
    sent (`lib/sceneAnswer.ts`).
  - "Reply in chat" shows the chat. It focuses the message box only with a mouse
    (`pointer: fine`), where there is no keyboard to raise and the chat is often already on screen.
- **The ending is the focus player's**, under their "Reply in chat" (centred). It is headed like
  "While you wait" (`StepHeading` with `whenSatisfied`): "When you're satisfied" in the who-line's
  bright gold over "End the scene". On a watcher's copy the line names the focus player instead,
  "When ◆ alice is satisfied", faint like "Waiting on" and not faded (`data-own`). Nothing names
  who pressed here: that is said on their cards. Then the
  label "A summary for the Public Record", a text field
  "What happened, in a line?" (at least 44px tall, growing as it wraps, at most 75 characters with
  the house `CharCounter`) and End Scene, centred, greyed out until there is text. It is filled
  once everyone else is finished and it is the focus player's move. The Public Record shows the
  line on up to two lines (14px) and cuts it, and the chat folds the finished scene to it under
  its title card, with "· N messages" after it.
- **The chat's scene is a title card** (`chat/SpanHeader.svelte` with an `eyebrow`): the time in
  12px capitals over the place's name (an `<AssetName>` for a holding, plain for a typed place; "Meanwhile"
  for Simultaneous, as in Play); then the situation as the scene's
  first words (16px, no speaker, no mark; drawn only here, from the `scene.started` post), then
  "With …" and the posts. A scene with no situation has the same card and no opening; an old
  scene's stored prompt keeps the place it always had under the card.
- **A peer is claimed in the speaker list** (`chat/SpeakerPicker.svelte`): the list gains a part headed
  CLAIM AND SPEAK AS holding the peers nobody plays (not shown to the focus player, who can't
  claim). A pick claims at once and switches the box to that peer; nothing changes before the
  server says yes, and a refusal shows as the chat's error line.
- **Watchers see the focus player's screen, in the faded copy.** A watcher of a started scene is
  anyone with no character in it while none is free. Their copy is always the focus player's,
  whoever the game is waiting on: the same pieces in the same words (except that a fact about whose
  something is, and the line over "End the scene", name them), with the Public Record field empty and disabled and the buttons doing
  nothing (the card disclosures still open). The setup
  form mirrors the focus player's
  draft, its controls drawn as the focus player sees them and dimmed only by the copy's fade,
  with `copyGuard` stopping a tap (see [Colour](../colour.md), on a copy's buttons); its heading
  and form sit in the watcher's-copy switch (Text above). The help row still opens.
- **The page scrolls them.** Neither panel is a scroller of its own, and neither pads
  itself beyond the space that keeps its last control off the tab bar.
