# Visual language: why

`docs/STYLE_GUIDE.md` and `docs/style/` have the tokens, recipes and rules. This is the reasoning it doesn't carry.

**Colour**

- **When two near-identical colours merge, the incumbent survives, never an average.** An average invents a new colour and shifts everything. Components reference role tokens, so any merge can be reversed by repointing one alias. [ADR-009]
- **Warmth lives in borders, not fills.** The corridor between the cool ladder and gold emphasis is only about ΔE 7 wide, so warm fills are invisible or impersonate gold. [COLOR_ROLES 7] **Narrowed 2026-11-10:** warm borders mark game pieces, and controls take neutral ones (Screen anatomy, Colour).
- **ΔE misreads near-black colours.** Judge dark-wash merges by screenshot. ΔE 4.8 between two dark fills read as the same brown. [ADR-009]
- **Check a new palette step against all player colours, not only `app.css`.** [ADR-009 Blue ramp]
- **"Resolving" is violet, because it isn't a warning.** Gold was nearly identical to the phase badge beside it; the owner picked from a live side-by-side. [COLOR_ROLES] **Superseded 2026-11-10:** violet is retired and status words are secondary text; the phase badge is gone, and the first player colour sits near violet (Screen anatomy, Colour).
- **Player colours stay out of the ramps.** They're categorical. A test checks `app.css` against `playerColor.ts`. They were retuned from neon into a 5.2–7.0:1 contrast band so no player's name shouts or disappears. [COLOR_ROLES, CHAT_VISUAL_HIERARCHY] **Amended 2026-11-10:** a new set in a 5.0–9.0 band, because colour-blind players tell colours apart by lightness (Screen anatomy, Colour). Keeping them out of the ramps, and the test, stand.
- **A peer wears its owner's colour, never the colour of whoever's roleplaying it.** Colour says whose character it is. [CHAT_VISUAL_HIERARCHY]
- **In-character bylines use a muted cast of the player colour.** A character's words aren't the player's own voice. [CHAT_VISUAL_HIERARCHY] **Superseded 2026-12-05 (owner):** a peer's name is in italics and the owner's full colour (Chat and the action log, "Speaking in a scene").
- **Gold is the brand colour, and "the game needs you" is a mark, not a fill:** the gold waiting glyph (Screen anatomy). Chat's solid gold unread pill goes. This replaced "gold fill means the game needs you" on 2026-11-08. Gold is used about 270 times across 52 files, too widely to carry one signal, and three fills already broke the old rule: the unread pill, the wash behind the resolving plan, and selected chips. Tone swatches are game-meaningful, so palette work mustn't move them. [CHAT_VISUAL_HIERARCHY S5, ADR-009] **Amended 2026-11-10:** gold splits into a deep gold for the game and a bright gold for you, and the waiting glyph is the bright one (Screen anatomy, Colour). The mark-not-fill rule and the tone swatches stand.
- **A take is blue, because it's something the viewer stands to gain.** Red (one tear from destruction) and orange (careful now) were tried first. [PROLOGUE_UX_ROUND2 5]

**Log marks**

- **A mark never encodes outcome, severity or magnitude;** other channels do that. One mark per family, drawn in one file. A new mark needs owner sign-off. [LOG_MARKS] *Except (owner, 2026-12-31):* the colour of the mark on an asset taken, destroyed or leveraged and on a torn note ([Chat and the action log](chat-and-the-action-log.md)).
- **"bob joined the table" wears the joiner's own shape in their colour (owner, 2026-12-24).** The line is about a player, so the player's shape is its noun, as an asset line wears its asset's type icon. It needs no new drawing, and it introduces each player's shape as they arrive. Before, it borrowed the scene's quotation marks.
- **A family gets a second mark only for a categorically hostile verb,** and it's a different object, not a damaged first one. A crack is invisible at 16px. [LOG_MARKS] Since 2026-12-31 only the torn sheet is one: the asset family's hostile verbs wear the type icon in a colour.
- **Marks are 16px and centred on the row, by owner ruling.** Baseline alignment adds 1.5px per row. Don't redraw the tear, die or podium without reading the silhouette constraints. [LOG_MARKS]
- **Detail goes where there's room.** Check a shape's smallest size before assigning it; that's why chat and rumor swapped shapes. [CHAT_VISUAL_HIERARCHY S5]

**Layout**

- **Columns are phones.** Every content column is a 360–440 band capped at 440; desktop only adds columns. Eleven ad hoc breakpoints caused tablet stretching. [LAYOUT_WIDTHS]
- **The record width is 316 and the dock 1070.** The plan body's 280 and 1040 are out of date: the owner retuned it. Its width is never a percentage, which would bring device-dependent wrapping back. [LAYOUT_WIDTHS status block] **Superseded 2026-11-09:** with the rail and overlay gone, the record is a normal phone column and the docks are 744 and 1112 (Screen anatomy, Foundations). The lesson stands: no percentages.
- **Sheets never nest.** Opening Feedback from Help closes Help. [FEEDBACK_AND_RESET 10] One exception (2026-12-11, Screen anatomy, "Concepts where they're met"): Help may open over another sheet, and nothing over Help. An asset peek is not a sheet (2026-12-11, Screen anatomy, "Asset peeks"): a small pop-up anchored to a name, which may open over a sheet.

**Prologue screens**

- **Suits are retired from the UI.** A suit only aliased two facts the UI can state directly: asset type and track. Tracks are POW, KNO, EST and ANY; value is shown as points since 2026-12-10 ([The Prologue: points replace ANY](prologue-points-replace-any-the-screens.md)). [PROLOGUE_UX_ROUND2 1–2]
- **Three vocabularies at three layers, on purpose:** the API says `heart`, the code says `wild`, the screen says `ANY`. Don't "fix" this. A grep for ANY finds labels, not machinery. [PROLOGUE_UX_ROUND3 2]
- **ANY is an English word, so prose needs rewording** ("a card marked ANY"), while chips don't. [PROLOGUE_UX_ROUND3 3]
- **"Card" stays, "playing card" goes.** [PROLOGUE_UX_ROUND3 9]
- **No rank ordinals.** In 2–3 player games rank 2 can be the top, so "2nd" would be false. [PROLOGUE_UX_ROUND2 7]
- **Any player can open any tile; only the on-turn player can claim.** The rules want players studying the board between turns. [PROLOGUE_CHOOSING 3]
- **Claiming opens a step ledger, not an inline form or a wizard.** A filled claim is about 1,150px, and the book lets steps happen in any order. [PROLOGUE_CHOOSING 4]
- **Three pips, one object with two homes.** Spending one moves it to the category header, which kills the "one from each" misread. [PROLOGUE_UX_ROUND2 4] Since 2026-11-28 the pip is a tile in miniature, not a disc (Screen anatomy, "Screens outside a plan").
- **Claimed tiles stay in place,** because position on the sheet is part of the game's texture. [PROLOGUE_CHOOSING 2]
- **The turn card keeps one height in every state,** so tiles never jump under the reader. [PROLOGUE_UX_ROUND2]
- **Filling marginalia is the right activity while waiting,** which is why the at-risk count stays during choosing and links to the Retinue. [PROLOGUE_UX_ROUND2 8]
- **The prologue explanation stays on the page behind a disclosure,** not in Help. [PROLOGUE_UX_ROUND2 9]
- **Reduced motion removes the travel, not the feedback.** The thing arrives instead of moving. [PROLOGUE_UX_ROUND2] *Read 2026-12-11 (Screen anatomy, Motion): fades and colour changes stay, at 120 ms; slides, bounces, turns and growth go.*

**Copy and shared UI**

- **The ending-vote vocabulary, "fell through" and other game terms are in [the rulings](../rulings/README.md).**
- **Copy that echoes the heading above it reads as a joke.** Add a fact instead. [LOBBY Session 3]
- **The lobby and the closing stage share a grammar but not collapse behaviour.** Lobby items are optional, so hiding them is free. A hidden closing blocker is a stuck table. [LOBBY R4]
- **Gold on rosters follows the waiting set.** The closing recap isn't gold, because it's a review. [LOBBY] **Superseded 2026-11-10:** rosters follow the player row: everyone the game waits on gets the waiting glyph, gold only on you (Screen anatomy, Colour). The closing recap stays plain.
- **Free-text caps come from measuring the rendered UI:** usernames 20, names 50, marginalia 160 (the most that fits four lines on a phone card). Example-pool entries fit one line at 34 characters. [PUBLIC_LAUNCH, POOL_CANDIDATES]
- **Ineligible cards are `aria-disabled`, not `disabled`,** so a tap can show the reason on touch. [as built]
- **Picker vocabulary:** a player is `PlayerChips`, an asset is `CardPicker`, a marginalium is `CardPicker` in marginalia mode, a small enum is a chip row. A third panel writing its own picker is the drift the form sweep removed. [FORM_SWEEP]
