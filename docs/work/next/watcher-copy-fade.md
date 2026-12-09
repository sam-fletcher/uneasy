---
title: "A watcher's copy: the actor's own colours, muted as a whole by 50% grey and 80% opacity"
order: 40
---

The watching-and-handing-off board (2026-12-08; private design canvas, page `p2`, artboards `WH2-05`,
`WH2-25`, `WH2-45`) replaced the copy's grey words. Set beside the actor's screen, the copy as built
looked nearly the same: only the words moved a shade, and every coloured thing stayed. Now:

- **The words keep the actor's shades.** Drop the text-token re-pointing on `[data-watching='true']`
  in `app.css` and the `.notice-text` exception under it. The `/* copy-keeps: … */` markers and
  `watchingColour.test.ts` existed to list what the re-pointing couldn't reach; with one filter over
  everything they have nothing left to guard, so remove them (or rework the test into the guards below).
- **The copy is muted by `filter: grayscale(.5)` and `opacity: .8`.** Put both numbers in `app.css` as
  tokens of their own: they are the levers if the look is tuned later.
- **Nothing that is the viewer's own fades.** The who-line, the "Ping me" row (`watcher-ping-row`), and
  every `data-watching='off'` part: "While you wait", the host's earned makes, a locked War ballot,
  `OwnSettled`, the simultaneous-reveal ballot. A child can't undo a parent's opacity or filter, so the
  fade goes on the copy's parts, never on a wrapper that holds an own part. In the Prologue the
  who-line sits inside the copy's wrapper today and has to move out.
- **A filter needs a box.** `[data-watching]` is `display: contents`, on which a filter does nothing.
  Whatever box takes the fade must keep the parent's flex gap (the board's quick version closed the gap
  above the Shake-Up's TOKEN POOLS).
- **Nothing `position: fixed` inside a copy.** A filter makes the copy the containing block for fixed
  descendants. Nothing fixed opens inside one today (the asset sheet portals to `<body>`; the war and
  rankings sheets live outside; the claim modal never opens on a copy). Add a guard test that keeps it so.
- **Meaning colours keep their meaning, muted with the rest** (Make/Mar, won/lost, the difficulty figure,
  at-risk red, a notice's words). No rule of their own.
- **Update `docs/STYLE_GUIDE.md` "A watcher's copy"** to the new look.

The accepted cost: at 80% opacity the faintest text sits around 4.2:1 on the page and 3.9:1 on a card,
under the usual 4.5 floor; main and secondary text stay well clear. Don't "fix" it by re-pointing faint
text: the owner accepted it for an inactive screen.

Verify with two-player screenshots at 375px, actor and watcher, in each phase with a copy: Prologue
choosing, ordering and declare (a player with no ANY card), a plan resolution, a scene setup, preparation
and the Shake-Up. Include one with an own part inside a copy (Host Festivity's earned makes), to show it
unfaded.
