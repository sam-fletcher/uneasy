# Five-player chips: 8px side padding

## What changed and why

The owner asked whether the player row could fit more chips at five players.
Measured at 375px with five ordinary names (Margaret, Theo, Rosalind, Ben,
Alexander; the viewer's clock showing), the row overflowed by 101px. Each chip
spends 42px besides its name: 1px border, 12px padding, 12px shape, 4px gap,
12px padding, 1px border. Tried in the page:

| Change | Overflow |
|---|---|
| none | 101px |
| chip padding 12 → 8px | 61px |
| … and gap 8 → 6px | 53px |
| … and gap 4px, edge gutter 4px | 37px |

The owner chose the padding alone. So at five players (`players.length >= 5`)
`PlayerRow` marks its row `crowded`, and a crowded row's chips take 8px side
padding through `--row-chip-pad`. `ChipClock` reads the same variable for its
window, so the clock still ends 8px from the chip's edge and slides out through
it. Below five players nothing changes.

The gap and the edge gutter stay at 8px: a narrower gap crowds the bordered
chips and invites mis-taps, and the gutter lines the row up with the columns
(and only shows at the scroll's ends).

## How it was verified

- `make check-fast` passes.
- Three new unit tests in `PlayerRow.test.ts` (the row is crowded at five and
  not at four; the crowded rule sets the padding through the variable; the
  clock's window sizes itself from that variable). Each bites under
  `make bite` (`>=` → `>`; `--space-2` → `--space-3`; the clock's `--pad` or
  `margin-right` hard-coded back to 12px).
- On this worktree's own server (private database), at 375px: five players →
  8px padding, overflow 61px, the clock window flush with the chip's inner edge
  and the clock 9px from the outer edge, both for your own clock and (as Theo)
  for someone else's. Four players → 12px, unchanged widths.
- `player_row.spec.ts` and `table_group.spec.ts` pass against this server.
- **Not run:** `make test-integration` (no Go changed), the full e2e suite.

## Behaviour changes to look at before merging

- Five short names (alice, bob, carol, dan, eve) now fit a 375px phone with no
  scrolling. `player_row.spec.ts` relied on them overflowing, so its overflow
  tests now use longer names. With those names your chip, in the third seat,
  centres exactly, so both fades show where the old test expected only the
  left. A new last-seat test covers the row stopping at its right end, which
  the old one covered by accident.
- Help's chip picture (`PlayerChipPicture`) keeps the 12px padding: it is one
  chip in a sentence, not a five-player row.

## Open questions for the owner

None.

## Noticed, not fixed

None.
