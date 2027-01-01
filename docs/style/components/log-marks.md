# Log marks

`LogMark.svelte` (`frontend/src/lib/components/`) holds 17 house SVG marks —
12 for the chat log, one per system-post family, plus five requested by name
and never reached through `markForCode`: `chat` (rule 5), `clock` (the waiting
glyph), `war` (the barbute), `written` (the pencil for words a player wrote) and
`place` (the map pin) — retiring the old Unicode
`FAMILY_GLYPHS`, of which only `§` actually existed in Spectral (the rest each
resolved to a different fallback font per platform, the real cause of the
metric fudges the old CSS fought). House icon idiom, same as
`AssetTypeIcon`/`CrownGlyph`: 24×24 viewBox, `stroke=currentColor`,
stroke-width 2, round caps/joins; die pips are the one filled/unstroked
exception. An unknown family renders nothing — every family is meant to have a
mark, so a blank is the louder bug than a fallback bullet.

`markForCode(code)` in `#lib/chat/chatFeed.ts` routes a `system_code` to a family
(covered by `chatFeed.test.ts`). `handler/system_posts_marks_test.go` guards
the other direction: no mark character may be baked back into a Go body string.

**A demand's lines.** Every line under `plan.make_demands` wears the hand (`markForCode`), and so does
a Make Demands plan's header (`planMarkFamily`), as war's lines and header wear the barbute. That
includes the demand's leverage and re-aim lines, which sit in the target plan's block; the
"prepared" line keeps the flag, and a stand-in's step on another plan keeps that plan's mark (the
coordinator's reading, not an owner ruling).

**Sizing.** The mark box is owned by the caller's `.log-mark` span, not the
component: `width/height: 16px`, `align-self: center`, `flex-shrink: 0`,
`color: var(--color-text-faint)` — overridden to `--color-accent` on
`.log.important`; war's barbute (`BarbuteMark`) and the demand's hand (`DemandHandMark`) bring
their own red and keep it on an important line. In a step the same hand is a button that opens the demand's card
(`DemandHandButton`, see [Play steps](play-steps.md)). Centre, **not
baseline**: a geometric mark centres, a letterform sits on the baseline.
`line-height` is never set anywhere in the chain, so it resolves to `normal` and
Spectral's own `hhea` metrics (ascender 1059 + descender 463 over 1000 upm) decide
the row. A 16px centred mark grows it by 0px; a 16px baseline-aligned one would
add 1.50px.
Don't add a `line-height` to "fix" this, and don't switch centring to
baseline or start (owner ruling: centring is right, including on rows that
wrap to two lines).

**The rules the set follows** — owner-approved 2026-07-22, don't re-litigate:

1. One mark per family, every family. No bullet fallback. (Rule 5's three borrowed
   marks are not `LogMark` drawings: the panel draws each one itself.)
2. The mark never encodes outcome, severity or magnitude. Severity is the
   gold rule, identity is the player's colour, objects are italic; the mark is
   only the *noun* — which part of the game the line belongs to.
   **One exception (owner, 2026-12-31): the colour of four lines' marks**, below ("Marks that
   cost a player something"). The drawings still name only the noun, and every other line's mark
   keeps this rule.
3. Never bake a mark into a body string. Bodies are prose owned by the
   log-markup renderer; the mark slot is the mark slot. (The Go guard test
   enforces this — it caught the scales headline and the crown emoji.)
4. The mark must render from something the app ships, or its shape, weight and
   colour are the reader's OS's choice.
5. The set is where house marks are *drawn*, not only where log families are
   listed. `chat` (a single rounded bubble — the mobile chat bar and the
   profile card's unread chip) has no `system_code`, is never reached via
   `markForCode`, and is requested by name — it lives here so "where do the
   marks live" has one answer. A new mark still needs owner sign-off; this
   one got it 2026-07-25. **Three borrowed marks are not drawn here.** Each is
   what the app already shows for that thing, so the set keeps no drawing of its own:
   - an asset's lines wear its type icon, `AssetTypeIcon` (owner ruling
     2026-12-08, which retired the crest that nothing else drew; "Asset lines", below);
   - a claim's "No other asset" line wears `NoAssetGlyph`, the dash for a slot
     with no asset (owner ruling 2026-12-09; `markForCode` says `no_asset`);
   - a join line wears the joiner's `PlayerShape` (owner, 2026-12-24; "Join lines",
     below).

   Check the set before drawing: `scene` is a pair of quotation marks and `rumor`
   is two offset bubbles, so the speech-shaped corner of the set is crowded.
6. **Detail goes where there's room for it.** `chat` and `rumor` swapped
   shapes on 2026-07-25 for this reason. `rumor` renders in the chat's 16px
   slots (a log line's, and a Prologue claim's), always at 16px, so it can afford the two-bubble shape — which
   also suits it, a rumor being a thing passed between voices. `chat` renders
   at 14px on the profile chip and 18px on the bar, i.e. it goes below 16px
   *and* it sits on the app's highest-traffic surface,
   so it holds the simplest shape in the set. Before assigning a shape, check
   the smallest size its slot will ever render at.

**Join lines.** A join line ("bob joined the table") is about a player, so its mark is the joiner's
own shape in their colour (`PlayerShape`, owner 2026-12-24; why in [Visual language: why](../../decisions/visual-language-why.md)).
`markForCode` says `player`, the post's `system_data.player_id` says who (`joinedPlayerID` in
`chatFeed.ts`), and the panel draws it: 12px, centred in the 16px slot. 12px is the builder's
choice, not ruled on by the owner, whose ruling that marks are 16px was made about the drawn
marks: it is the size the shape has beside every name, and the outlines are solid and nearly fill
their box, so at 16px one would look much heavier than the stroked marks around it. The shape
is read from the roster as it is now, so lines written before follow a player's look. A player
the roster lacks leaves the slot empty, as an asset line does.

**Asset lines.** An asset line's noun is the asset itself, so its mark is the
asset's type icon, the one the asset pickers and the help already draw:
`created`, `renamed`, `taken`, `destroyed` and `leveraged` wear the asset's type (looked up from
the asset the line names, destroyed assets included; a line whose asset the client does not hold
keeps an empty slot, never a crest); `main_character` wears the peer icon, since a main character
is always a peer, and so do `arrival.scheduled` and `arrival.arrived` (a delayed newcomer, on the road
or at court), since a newcomer is too; `refreshed` wears the die (`roll`), faint like every log mark,
never orange.
The icon inherits the slot's ink, not its own `--color-text`, so on an important
line it takes the accent gold, like every mark in the slot, unless it has a meaning colour (next).
Propose Duel's finished "Stakes set" line wears the peer icon in the same slot,
since both duellers are peers. The plan page's Refresh heading takes the die
before its word, in the heading's own gold, so the action, the leveraged card's
die and the log's line share one mark.

**Marks that cost a player something** (owner, 2026-12-31: "Icons and torn sheet. Blue taken,
orange leveraged, red destroyed, red torn sheet; words stay as they are"). Four lines colour
their mark, and only the mark (`toneForCode`):

| line | mark | colour |
|---|---|---|
| `asset.taken` | the asset's type icon | blue (`--color-highlight`) |
| `asset.destroyed` | the asset's type icon | red (`--color-danger`) |
| `asset.leveraged` | the asset's type icon | orange (`--color-leveraged`) |
| `marginalia.torn` | the torn sheet | red (`--color-danger`) |

The colour holds on an important line too, as war's barbute and the demand's hand do (the
coordinator's proposal, which the owner read before choosing and didn't object to). The
words say what happened, so a colour-blind player loses nothing but the quick scan. A take inside
a Prologue claim is coloured by the claim's own rules ([The Prologue's chat](../../decisions/the-prologues-chat.md)), and a
torn sheet outside the log takes the colour of wherever it is drawn. A plan's or phase's own
line keeps its own mark, uncoloured, even when it tells of a take or a break; which of them also
post a coloured line is in DECISIONS, "Chat and the action log".
The torn sheet is a different object from the sheet, not a damaged one: at 16px a crack or a
nick is invisible.

**Borrowing a mark outside the log** is rule 5 working as intended, not an
exception to it: the prologue closing stage's "Shore up at-risk assets" row
renders `<LogMark family="tear">` at 16px, because those assets are one tear
from destruction and the torn sheet is already the house's word for that.
Borrow by name, size the box yourself (the component fills whatever box it is
given), and only when the mark's *noun* is the thing the slot is about — a
mark picked for its silhouette is a new mark, and that needs owner sign-off.

**The map pin** (`place`, the owner's choice from five drawings, 2026-12-27) stands for Hailing
From. A Prologue claim's shut row puts the mark of what the tile gives before its name, 16px in
deep gold: the note sheet for a title, the scales for a law, the bubbles for a rumor, the pin for
Hailing From. Inside the open claim a note sits behind the note sheet at 14px
([The chat feed](chat-feed.md)).

**One ranking mark, everywhere.** The `ranking` podium is *not* chat-only.
`PublicRecord.svelte` reuses the same `<LogMark family="ranking">` on its engrailed
dividers (`.engrailed-rank`, 16px), so the Public Record and the chat card share one
component and can't drift. Consequently `★` now means **only Main Character**
(the `AssetCardSelectable` badge) and `✶` **only the Shake-Up**, app-wide —
neither doubles as the ranking marker any longer. Help's Public Record
figure draws the same podium on the same engrailed line (owner, 2026-12-04; it once
left the podium out as unreadable at that scale).
