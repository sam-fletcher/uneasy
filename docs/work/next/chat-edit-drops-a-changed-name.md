---
title: "Chat: an edit that only changes which asset a name points to is dropped"
order: 30
---

Occasional. You type "#The Mill" without picking it from the list, so it goes as plain text. You edit the message, pick
The Mill and Save: the field closes and nothing is sent. The same happens when you pick the other of two assets with one
name, and for a hand-typed `@name`, which then never pings.

`saveEdit` in `ChatPanel.svelte` treats the edit as unchanged when the visible words match (`body === ed.origBody`), and
the effect above it keeps no draft for the same reason. The words are the same; what is stored is not.

**Done when** both cases save, an edit with nothing changed still closes without stamping "(edited)", and each has a
test that fails without the fix. Found by re-reviewing #652. Its cause was checked with the page's own functions, not in
a browser.
