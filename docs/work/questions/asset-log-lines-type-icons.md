---
title: "Should an asset's log line wear its asset-type icon instead of the crest?"
checked: "STYLE_GUIDE: Log marks (rules 1–6 and the hostile-verb amendment, owner-approved 2026-07-22: one mark per family, the mark is the line's noun, objects are italic, LogMark is where house marks are drawn). The archived log-marks plan (crest for asset.created / renamed / refreshed / main_character, crossed swords for taken / destroyed / leveraged); it does not mention type icons. DECISIONS: Chat and the action log (one job per channel, typography is element identity; the persona picker's peer icon rejected for repeating what the italics say); Screen anatomy (one mark means war everywhere, one shape means 'new' everywhere, the type glyph leads an asset on new-asset headings and shut rows, the shut-card dot on the type icon, a great helm rejected for reading like the crest); RankMark's note (a shield rejected as used elsewhere). The rules overview (a plan's shield holds its tokens). DESIGN_PRINCIPLES has nothing on marks. The rulings pull both ways and none names log lines about an asset, so it is the owner's call; options 2, 3 and 4 would reverse an owner-approved rule."
---

The routine asset lines in the log wear the crest, a shield (`LogMark` family `asset`):
a new asset, a rename, a refresh, a new main character. Taken, destroyed and leveraged
wear the crossed swords. Outside the log the crest appears once in play (plus its
`/dev/styleguide` demo): Propose Duel's finished line "Stakes set: Ana's *Ser Ott*
faces Bram's *Dame Orr*", where it marks the two duelling peers (its commit gives no
reason for the crest). Everywhere else an asset is shown by
its type icon (`AssetTypeIcon`): retinue cards, pickers, Prologue tiles, the new-asset
heading, the shut-card dot.

The 2026-07-22 marks rules make the mark the line's *noun*, one per family, so "asset" is
one mark whatever the type. The record of that design doesn't mention the type icons.

**For the type icons:** they are already how the app shows an asset, and other rulings
want one shape to mean one thing everywhere (war's barbute, the "new" dot). A reader
could tell a new peer from a new holding at a glance. The words already say it ("Ana
created the peer *Bram*"), so the gain is in the glance. The shield would also show up
less (refresh lines keep it, below), and it is a shape that has already counted against
other marks (a great helm for war, a shield for the rank mark). And the crest reads as a
shield (the owner first took it for one), a word this game already uses for something
else: each plan's shield, where a preparer's token sits, which anyone else preparing that
plan must outrank. The app never draws that shield (it shows as prep-grid pips), but the
word reaches players, in the fall-through log line "the plan token comes off the shield"
and the refusal when a higher rank holds the plan. A reader who knows the book may take the
crest for that shield.

**For the crest:** one mark keeps saying "asset event". The channel rulings give the
object's identity to italics, not the mark, and the persona picker turned down a peer
icon for repeating what the italics say. Crossed swords on a destroyed asset and a peer
icon on its creation would sit side by side as unrelated shapes. A type icon in the log
slot is also a glyph from outside `LogMark`, the one place house marks are drawn (rule 5),
unless `LogMark` hands that slot to `AssetTypeIcon`.

**Options:**

1. **Keep the crest** (as built).
2. **Type icon on the routine lines** (created, renamed, main character); hostile lines
   keep the crossed swords.
3. **Type icon on every asset line,** with hostility left to the words and the gold rule.
   This drops the asset half of the hostile-verb amendment.
4. **Drop the crest from the app altogether:** 2 or 3, plus the duel line takes the peer icon,
   and a refresh line takes its assets' type icon when they share one. A refresh of mixed
   types needs some other mark, since it has no one type. Choosing 4 opens that as a
   follow-up question: a new mark to draw and sign off.

Under 2 or 3, **a refresh line keeps the crest** (under 4 it doesn't): one `asset.refreshed` line can name
several assets of different types ("Ana refreshed *Bram* and *the Mill*"), so it has no
one type to show. A main-character line always shows the peer icon.

**Cost:** 2 or 3 is small, and client-only. No asset line carries its type in the post's
data (`handler/system_posts.go`), but the client already holds every asset, destroyed ones
included, so it can look the type up by `asset_id`. That works for old lines too. The
mark is chosen from the post's code alone today (`markForCode` in `chatFeed.ts`), so
the log row's one render site would pass the asset in, and the routing tests would grow.
Option 4 adds the new mixed-refresh mark, the duel line's icon, its `/dev/styleguide` demo,
and retiring `LogMark`'s `asset` family.

**The duel's "Stakes set" line is a choice of its own** under 2 or 3. Both duellers are
peers, so the peer icon fits it as well as it fits a log line, but nothing forces the
move: refresh lines keep the crest under 2 and 3. Under 1 it keeps the crest; under 4 it moves.

**Decision for the owner:** 1, 2, 3 or 4?
