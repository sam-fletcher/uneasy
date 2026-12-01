# Marks board (round 14)

A design session: no product code. The owner ran the marks board on the private canvas, page `r14`.

## What changed and why

- **Answered and deleted:** the questions on the player row's details, the notice marks, the star,
  the Shake-Up's notice tones and the push-blocked rule.
- **Three build items:**
  - `next/notification-marks.md`. A red badge on the corner of a door means something needs you:
    your own chip when an asset is at risk, and Play when it's your move. A blue dot means
    something is new since you looked, and it sits on the corner of a label or inline beside an
    entry. The profile shows "4 unread".
  - `next/at-risk-line-own-retinue-only.md`. Someone else's retinue loses its at-risk line.
  - `next/push-blocked-notice.md`. The notifications-blocked help becomes a warning notice with a
    plain list under it.
- **Kept as built, with nothing to do:**
  - the danger octagon and the info "i" (signed off), and the octagon on errors;
  - the Shake-Up's tones;
  - the star;
  - "You" on your own chip, ranks off the chips, and the chips centred from 744px;
  - your own at-risk cards red in every picker (see the decisions file for the reason).
- **The owner's lead** was to treat the at-risk triangle as a "look at me" notification instead of
  a warning. Every new asset arrives with one note, so the triangle sat on almost every chip, and
  mostly on other players' chips, where the viewer can do nothing. That led to a general test: a
  warning appears only where the viewer can act on it.
- The rulings, what lost and why, and the owner's reservation are in the private decisions file
  under "Screen anatomy" → "Marks". The reservation: two players are blue, so the blue dot may
  confuse at the table.

## How it was verified

`make check-fast` (it includes the tracker check). Nothing else ran, since there is no code. The
screenshots on the board came from a seeded dev game at 375px.

## Behaviour changes to look at before merging

None. The repo changes are tracker files only.

## Open questions for the owner

None from this board. The other "new"-dot questions stay open as they were:
`seen-across-devices-choices`, `own-writes-not-new` and `profile-finished-unread`. The dot changes
colour and position, not meaning. Their text still says "pale"; whoever builds
`notification-marks` can reword them.

## Noticed, not fixed

- `AssetCardSelectable`'s at-risk count explains itself only in a `title` tooltip, which phones
  never show. The owner accepted this as an exception to "colour is never the only signal".
- The info notice tone is used on no product screen yet, only the styleguide.
