# Watcher copy: 30% grey, not 50%

## What changed and why

The owner noticed that player 1's lavender looks grey in a watcher's copy, and ruled
(2026-12-11) that the copy's grey drops from 50% to 30%; the opacity stays at 80%. The
2026-12-08 ruling that set the fade named these two numbers as the levers for tuning it.

- `--watching-grayscale` in `frontend/src/app.css` is now `0.3`. Nothing else in the fade
  changes: one filter and one opacity, on the same boxes.
- Lavender is the palest of the five player colours and already as colourful as sRGB allows
  at its lightness and hue, so a fade that removes a share of each colour leaves it closest
  to grey. At 50% it kept 42% of its colourfulness, at 30% it keeps 58%.
- The grey only touches coloured things (the parchment text is near-neutral), so no text
  contrast changes. Gold headings and buttons keep a little more of their gold, and still
  read muted beside the actor's own screen.
- The numbers are also pinned in the unit test `watchingCopy.test.ts`, five e2e specs
  (`host_festivity`, `main_character_choice_copy`, `prologue_copy`, `scenes`,
  `shake_up_copy`) and three lines of `docs/STYLE_GUIDE.md` (one of them said names keep "half" their hue; at 30% grey they keep 70%); all now say 30%.

Considered and turned down, with the owner: raising the dimming instead (against the
near-black page, dimming also drains colour, and faint text would fall further below 4.5:1),
and changing lavender itself (no lavender that keeps every palette check is more colourful).

## How it was verified

All against this branch's code:

- `make check-fast`: passes (4,419 unit tests).
- `make bite` on `app.css`, putting `0.5` back: `watchingCopy.test.ts` fails on it and passes
  on `0.3`.
- The five changed e2e specs against this branch's own server (`:8196`, private database):
  28 passed.
- Screenshots at 375px from the branch's server: a Seek Answers copy (carol watching alice)
  and a Prologue copy (alice watching bob, Titles open), as built and with `0.5` injected for
  the before.

Not run: `make test-integration` (no Go change) and the full e2e suite (only the specs that
assert the number were run).

## Behaviour changes to look at before merging

- Every watcher's copy, in every phase, is a little more colourful: player colours, the gold
  heading, the meaning colours. Check it still reads as "not your move" at a glance.

## Open questions for the owner

None.

## Noticed, not fixed

- The fade's numbers are written out in five e2e specs as literals (`'grayscale(0.3)'`), so
  the next tuning edits all five again. They could read one shared constant.
- `docs/work/questions/motion-own-claim-to-copy.md` still describes the copy as "50% grey, 80% opacity" in its
  `checked:` field. It is another entry's file, and the question itself isn't about the grey, so it is left as is.
- A Prologue copy still looks greyer than a plan's. Same fade, but its lavender is only
  12px names and 11px shapes, and most of its text is already the secondary shade.
