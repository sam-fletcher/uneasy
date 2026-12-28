---
title: "Chat on an iPhone: with the keyboard up, little fits above the message box"
order: 347
---

**Seen in the iOS simulator** (iPhone 17e, Safari, a table in the main event, 390pt wide), on `main` as it was at
16e346b6d (iOS 27.3) and with `#` naming built (iOS 27.2), the box at the same height in both: tap the message box and the page is panned so the box sits high, about a third of the way down, with blank space under the pane
bar above the keyboard. Very little history shows above the box, and the `#` list, once built, holds its tabs, one row and the
next heading, where [Naming an asset in chat](../../decisions/naming-an-asset-in-chat.md) expected three or four rows.

**Not known:** whether a real iPhone does the same, whether the installed app (Home Screen) does, or an Android phone.
The cause has not been looked for: nothing in the chat pane moves the message box for the keyboard (only the list
over it is sized to the room there is), and `app.html`'s viewport meta sets no `interactive-widget`.

**Done when** the box sits just above the keyboard on an iPhone, or we know the browser gives no way to.
