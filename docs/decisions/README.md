# Decisions

Product, UX and architecture choices that are still in force, with the reasons and the alternatives that lost. Game rules are in [the rulings](../rulings/README.md); reasoning about game design is in [the design principles](../design-principles/README.md). It was distilled on 2026-11-07 from the plans and audits now in the owner's private archive, each checked against the code, and moved into this repo on 2026-12-13.

- **Read this before proposing a change of direction.** Many ideas here were already tried or rejected.
- **A bracket names the source:** a file in the private `archive/` (`_PLAN` and `_SPEC` left off), or an ADR in this folder.
- **Add a decision when it's made,** one line and its reason, in the file for the area it belongs to. A new Screen anatomy block is a new file in `screen-anatomy/`, with its line in that folder's index. Reasoning that generalises goes in [the design principles](../design-principles/README.md).
- **Keep every file under about 25 KB,** so it can be read in one go. Split one that grows past that, and give each part its own line in its index.
- **Links to the owner's private design canvases stay (owner, 2026-12-24).** Several Screen anatomy blocks link the claude.ai canvas their ruling came from. Only the owner can open one, and a link gives no access, so it is safe in a public repo; a later design session follows it to the boards that names like `LR6-01` point at.
- **Code cites these by name:** `DECISIONS, "<section or block>"` means the file of that name here or in `screen-anatomy/`; `ADR-00n` means `adr-00n-*.md` here.
- **The private archive** (`adr/archive/`) holds every old plan, spec, audit and hand-over note, frozen on 2026-11-07. Read it for the full story behind a decision, not for what's true now: [Things the old docs get wrong](things-the-old-docs-get-wrong.md) lists where it's wrong.

Paths starting `archive/` or `design/`, and a bracketed source such as `[PLANNING]`, name files in the owner's private folder (`adr/archive/`, `design/`), not in this repo. The rules files and the rulebook are private too: the private `CLAUDE.md` above the main checkout says where they are.

## Which file to read

- Proposing a feature, a change of scope or audience → [Product and intent](product-and-intent.md)
- Changing the server's shape: the rules core, `db.Store`, plan handlers, `ResolutionData`, choices → [Architecture](architecture.md)
- Touching the chat feed, the action log, unread state or pings → [Chat and the action log](chat-and-the-action-log.md); what a war's peace talks post is in [Peace talks](screen-anatomy/peace-talks.md)
- Touching how a chat message names an asset (`#`), the `@` and `#` list, or how either reads once sent → [Naming an asset in chat](naming-an-asset-in-chat.md)
- Touching who the chat box speaks as in a scene, or what it keeps of that → [Who the chat box speaks as](who-the-chat-box-speaks-as.md)
- Touching what happens when a player sends a chat message: how it looks before the server has it, a slow send, a failed one, sending again → [Your own chat message, from the tap](your-own-chat-message.md)
- Touching any screen's layout, sizes, boxes, colour, marks or motion: its index says which block → [Screen anatomy](screen-anatomy/README.md)
- Adding or merging a colour token or palette step → [Visual language: why](visual-language-why.md)
- Creating a row in `plans` from the game's own code, or storing anything new that waits on a row → [What counts as a plan](what-counts-as-a-plan.md)
- Showing or reporting an error, or choosing an error status code → [Errors](errors.md)
- Touching hosting, deploys, the CSP, dev routes, rate limits or which browsers we support → [Hosting and operations](hosting-and-operations.md)
- Touching accounts, passwords, passkeys, sessions, feedback or password reset → [Accounts, feedback and reset](accounts-feedback-and-reset.md)
- Touching link previews, join links, invites or shareable posters → [Sharing](sharing.md)
- Touching push notifications, reminders, the bell or presence → [Notifications](notifications.md)
- Touching what one push carries, or when a chat ping may notify again → [One push per table](one-push-per-table.md)
- Touching muting, what happens when a mute or the reminders end, or the Profile's Notifications section → [Quieter reminders](quieter-reminders.md)
- Touching the steps for turning notifications on (iPhone, blocked browsers), installing the app, the test notification, "Notifications are off", or what the UI calls the game → [Notification help](notification-help.md)
- Touching the Prologue's rounds, tiles, takes, ANY or the tie ladder → [The Prologue: simultaneous rounds](prologue-simultaneous-rounds.md)
- Touching the Prologue's points: the numbers on tiles, the board, the round-end reveal, a peer's marginalia, the help → [The Prologue: points replace ANY](prologue-points-replace-any-the-screens.md)
- Touching how a Prologue claim looks in the chat (its row, counts, colours, glyphs, order), or the round and act pips on the Public Record → [The Prologue's chat](the-prologues-chat.md)
- Reviewing code, hunting a bug, or before reporting work done → [Recurring bug shapes](recurring-bug-shapes.md), which says which of its four parts to read: [server and rules](recurring-bug-shapes-server.md), [which answer is newer](recurring-bug-shapes-order.md), [drawing the page](recurring-bug-shapes-page.md), [tests](recurring-bug-shapes-tests.md)
- Picking up something shelved, like @mentions, Long Campaign or email reset → [Deferred designs](deferred-designs.md)
- Reading the private archive → [Things the old docs get wrong](things-the-old-docs-get-wrong.md)

## ADRs

The decisions big enough for their own record. They keep their numbers because the code cites them. ADRs 001–005 are in the private archive; these files carry what survived. A new one is numbered from 011.

- Touching what a player who isn't acting sees of a plan (read-only views, watcher tiers) → [ADR-006](adr-006-read-only-display-tiers.md)
- Touching the monarch, titles or the line of succession → [ADR-007](adr-007-monarch-line-of-succession.md)
- Touching Shake-Up spending: pay or abandon, reactions, refunds → [ADR-008](adr-008-shake-up-spend-commitment.md)
- Adding or renaming a colour token, or the primitive and semantic tiers → [ADR-009](adr-009-design-tokens.md)
- Touching how the table page orders what it receives: messages, reads, reconnects, the hand-off gate → [ADR-010](adr-010-one-message-per-move.md) (built)
