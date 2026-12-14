# Scenes

Scene setup (`SceneSetupForm.svelte`) and the scene's panel (`SceneDetailsPanel.svelte`)
are the Play pane's two scene steps. They were never mocked up, so they apply the rules
above as written; the questions those rules left open are in `docs/work/questions/`. The page
draws the step's heading above both ("Your move" or "Waiting on otto" over "Set the scene", "The
scene"), so neither draws one.

- **A small heading, then words, not a panel.** Scene idea, Where, When, Who else is here, The
  situation, At, With and For the Public Record are each the step sub-heading (`.choices-header`
  from `planPanel.css`: 12px, capitals, letter-spaced, deep gold; see ["Play steps"](play-steps.md)) with the
  group's content under it. Neither scene file restyles it. A field's own prompt, where one is
  written, is the 14px secondary label (`.picker-label`); the scene's fields carry theirs as an
  `aria-label` and a placeholder, so none is drawn. There is no box, wash or rule around any of
  it; the step gap (16px) separates the groups and 8px separates a sub-heading from what it heads.
- **Controls come from the recipes.** The six durations are compact `Chip`s (three to a line
  on a phone, wrapping without a width query); a place and a time can also be typed, in
  a 44px field on the raised surface with the control border and 16px type. A typed place
  and a picked holding are alternatives, as are a typed time and a chip: choosing one clears
  the other, and the picked card or chip is the only thing that wears the selected border.
  Holdings and peers are the shared asset cards. A scene's one main button is "Begin Scene"
  (greyed until a place, a time and a situation are chosen) or, for the focus player, "End Scene"
  (greyed until the Public Record has its line). A peer is never claimed here: see the chat's
  speaker list, below.
- **The started scene is a sentence of cards, centred** (`SceneDetailsPanel.svelte`): the time
  (*Days later*, or "Meanwhile" for Simultaneous, or the typed note as written) in deep gold
  italic at the step heading's size (`--text-heading`; the owner ruled that the scale gains no step), then AT and
  the place's card (a typed place has no card: its name, plain, since italics mean an asset), WITH and the cards of those present (the focus
  player's main character first), then the setter's line and the situation, which are
  `plans/shared/QuotedText.svelte` ("ALICE SETS THE SCENE", the name in their colour). Each card
  says "Played by …", or "Not claimed in chat yet" for a peer nobody plays. A scene with no
  situation (one begun before it was asked for) draws no setter line; if it has the prompt it was
  set with, that stands in the situation's place, centred the same way ("THE PROMPT"). The
  time's italic is the one italic that is not an asset's name, by the owner's ruling
  (`inlineText.test.ts` lists it).
- **Ending a scene writes its line on the Public Record.** For the focus player, in a section of
  its own (ending is a different act from setting up, not a sub-step of it): the heading "For the
  Public Record" centred between two hairlines, the plan sheet's track heading (`.track-name` in
  `planPanel.css`, reused as it is), set off by the 24px gap between larger parts; then a text field "What happened, in a line?" (one line tall,
  growing as it wraps, at most 75 characters with the house `CharCounter`); End Scene stays
  greyed out until it has text; the field is at least a tap target (44px) tall. The Public Record
  shows that line on up to two lines (14px) and cuts it, and the chat folds the finished scene to
  it under its title card, with "· N messages" after it.
- **The chat's scene is a title card** (`chat/SpanHeader.svelte` with an `eyebrow`): the time in
  12px capitals over the place's name (an `<AssetName>` for a holding, plain for a typed place; "Meanwhile"
  for Simultaneous, as in Play); then the situation as the scene's
  first words (16px, no speaker, no mark; drawn only here, from the `scene.started` post), then
  "With …" and the posts. A scene with no situation has the same card and no opening; an old
  scene's stored prompt keeps the place it always had under the card.
- **A peer is claimed in the speaker list** (`ChatPanel.svelte`): the list gains a part headed
  CLAIM AND SPEAK AS holding the peers nobody plays (not shown to the focus player, who can't
  claim). A pick claims at once and switches the box to that peer; nothing changes before the
  server says yes, and a refusal shows as the chat's error line.
- **Watchers see the same screen, in the faded copy.** The started scene's panel is drawn for
  everyone but the focus player as a copy of theirs: the same pieces in the same words, with the
  Public Record field empty and disabled and End Scene greyed out and doing nothing (the card
  disclosures still open). The setup form mirrors the focus player's
  draft, its controls drawn as the focus player sees them and dimmed only by the copy's fade,
  with `copyGuard` stopping a tap (see [Colour](../colour.md), on a copy's buttons); its heading
  and form sit in the watcher's-copy switch (Text above). The help row still opens.
- **The page scrolls them.** Neither panel is a scroller of its own, and neither pads
  itself beyond the space that keeps its last control off the tab bar.
