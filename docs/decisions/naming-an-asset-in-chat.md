# Naming an asset in chat

Ruled by the owner on 2026-12-27, in two passes (yes to all five questions, then to all four), on [the board's canvas](https://claude.ai/artifact/7B5d6UWaNDhRQuXxMc5jmv): page `p1` the symbol and the list, `p2` how a name reads. Built in `lib/chat/chatMentions.ts` and `handler/mentions.go`.

The owner asked for it after playing scenes: "it would be valuable to be able to reference assets beyond the peers in the scene. I think a separate symbol might be warranted for them (not @)." Until then only a peer in the scene, or a player, could be named ([Chat and the action log](chat-and-the-action-log.md), "Pings").

- **`#` names an asset, and `@` stays for calling someone** (`NA1-21`). The nearest precedent is GitHub's: `@` is a person, `#` a thing with a page of its own. Rejected:
  - `@` for both, as Notion has it: one symbol would ping some names and not others;
  - `/`: it promises a command;
  - `[[`: known to people who keep wikis, and four taps on an iPhone;
  - `&`: nobody has learned it, and it already means "and".
- **`#` never notifies anyone,** the asset's owner included, and a peer in the scene included. **The rule: `@` calls someone, `#` only names something.** It is also the way to speak about a peer in the scene without calling on their player: in a turn scene an `@` makes the game wait on that player again ([Who the scene waits on](screen-anatomy/who-the-scene-waits-on.md)).
- **One button, two tabs** (`NA1-10`, `NA1-11`). The `@` button in the message box stays the only one. Its list gains two tabs, "Ping a peer" ("Ping a player" as yourself) and "Name an asset". Switching tab swaps the symbol in the box, and typing `#` opens the second tab directly. On an iPhone `#` is three taps and `@` two (`NA1-20`), so a phone player needs a way in, and the tabs teach the symbol and say what each does. Rejected:
  - a second button in the box (`NA1-14`): it narrows every line you write, and two buttons side by side had already lost ("Speaking in a scene, and the message box");
  - one long list under `@` (`NA1-16`): the peers fill most of what shows;
  - no button (`NA1-17`): most players would never find it.
- **It lists every asset at the table:** anyone's, all four types, peers included. Every player can already see every asset's name and card, so the list gives nothing away. **A destroyed asset shows only when you type part of its name,** greyed and marked "destroyed" (`NA1-36`): people still talk about what burned down.
- **Before you type, the scene comes first** (`NA1-30`): the scene's place, then assets named lately with `#`, then yours, then each other player's. Three or four rows show above a phone's keyboard, and a conversation comes back to the same few things. Typing finds any word in a name (`NA1-34`). Rejected: by player, yours first (`NA1-31`); A to Z (`NA1-32`); buttons for the four types above the list, which cost a row (`NA1-33`).
- **The `#` shows while you write and is gone once it's sent** (`NA1-12`, `NA2-10`). In the message the name is part of the sentence: italic, in the colour of the words around it, with the dotted underline of a name that opens its card ([Asset peeks](screen-anatomy/asset-peeks.md)). It reads the same in Says, Does and table talk, and copied text has no `#`. A peer named with `#` looks like any other asset, while a ping keeps its `@` and its owner's colour, so the two never look alike. Rejected:
  - keeping the `#` (`NA2-11`): a hashtag in the middle of someone's speech;
  - the owner's colour (`NA2-12`): close to a ping, and four colours in one conversation;
  - the type's icon in front (`NA2-13`): it interrupts the sentence, and the card shows the type.
- **It works everywhere the chat's message box is:** as a peer or as yourself, in or out of a scene, in the Prologue for the assets made so far, and while editing a message. Not in the game's other text boxes (a scene's situation, a plan's narration) for now: those words are also shown outside chat, and each place would need work of its own.
- **Punctuation or an apostrophe typed right after a picked name removes the space the pick added,** for `@` too: "The Rose Garden's gate", not "The Rose Garden 's gate".
- **Assets only.** Laws and rumors are whole sentences with no short name to put in a message, and "your Make War" can already be typed. Revisit if playtesters ask.

**The design session's reading, not put to the owner:**

- An asset is listed once, in the first group it fits. "Lately" is the last three assets named with `#` in the messages the page has loaded, newest first. Within a player's group the main character comes first, then oldest first, as the boards drew it; the other players follow the order of the player row. Once you type, the same order holds with no headings, destroyed assets last.
- A row is the owner's shape, the type's icon and the name in italics, the order of a card's title line. The `@` tab's rows stay as built.
- Before any asset exists (the lobby) there are no tabs, and the `@` list is as it was.
- A main character nobody has named yet isn't listed: there is nothing to write. Everyone has one from the moment they join, so this is what "before any asset exists" means in play, and why the lobby has no tabs. This is our reading from building it, not the owner's.
- When the open tab has no match for what you typed but the other one does, the tabs stay, with a line such as "No peer here by that name" under them. Enter then does nothing, so a name you meant to pick isn't sent by accident. When neither has a match, the list closes.
- The punctuation that removes the space is the kind that closes: a full stop, comma, colon, semicolon, question or exclamation mark, ellipsis, closing bracket or closing quote, and an apostrophe. An opening bracket or quote, a dash, `#` and `@` keep it. (The owner said yes to "punctuation or an apostrophe".)
- A `#` typed by hand right before a picked @name doesn't stop the ping.
- The button is announced as "Ping someone or name an asset", and typing a name finds it whichever way its apostrophes and accents are typed.

**Told to the owner, who had nothing to decide:**

- An old message shows an asset's current name, as it does a peer's, after a rename or a change of owner. A destroyed asset's name stays, and its card says it is destroyed.
- A tab still open on the old code shows "#@The Old Rose and Crown" until it is reloaded. The stored form was chosen for that: a `#` in front of the token the old code already draws. A token of a new shape would have shown players its raw code. So it ships in one step.

**Other apps, checked 2026-12-27.** GitHub's announcement of issue autocompletion and Notion's help page confirm the uses above. What `#`, `/` and `[[` mean in Discord, Slack, Instagram and Obsidian is from general knowledge, not checked. The iPhone keyboard was read off the iOS 27 simulator; no Android keyboard was checked.
