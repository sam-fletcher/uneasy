---
title: "Does the 8px screen gutter feel too close to the edge? Owner's production trial"
order: 320
---

On 2026-12-09 the owner ruled one screen gutter for the whole table page: 8px
from each side on the Main Event, the lobby, Prologue, Shake-Up and end, and on
the title bar, the player chips and a watcher's ping row above them, and the
Public Record (see "Layout widths" in `docs/style/layout-widths.md`). Before that the
Main Event sat 8px in, the other four screens, the chips, the ping row and the
Public Record's lists 16px, and the title bar 4px, with no recorded reason. Every
one of them now pads its sides by `--layout-gutter` in `app.css`, so a different
value after the trial is a one-line change there.

Platform guides put words about 16px from the edge on a phone, so 8px is below
the convention and was chosen knowingly. The owner will use the live app for a
while and say whether anything feels too close to the edge. Nothing to build
until then.

If it does, the options that were weighed are in the private decisions file
under "One screen gutter" (words at 16px with boxes at 8px; 16px for
everything). Either one means measuring the Main Event first: its plan panels'
one-line and one-height promises were measured against a 344px box.

The title bar's Home and Help are 44px tap boxes with a 14px icon inside, so at
8px the boxes sit on the gutter and the icons about 20px in. Padding 0 would put
the icons about 12px in, nearer the 8px edge of the chips and tiles, with the
tap boxes flush against the screen edge. Look at it on a real phone and say which.

Also decide then, with the same evidence, whether these should join the gutter.
They still pad 16px from the sides and were left alone:

- the connection notice (`ConnectionNotice.svelte`)
- the site header on the pages outside the table (`routes/+layout.svelte`,
  `.site-header`)
- the Chat feed (`ChatPanel.svelte`, `.feed`)
- the table page's error rows (`routes/table/[id]/+page.svelte`,
  `.table-page :global(.error)` and the error boundary's `.boundary-failed`)

Delete this file once the owner has answered.
