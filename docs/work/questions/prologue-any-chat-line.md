---
title: "What should the chat say when a claim gains an ANY?"
checked: "The private decisions file, 'Simultaneous Prologue rounds' (2026-12-09), says an ANY is a wild rank with no asset and that a take's line comes straight after 'took'; it names no wording for the ANY's line. The rulings and design principles say nothing about this line. The style guide's chat-line rules cover asset lines, which an ANY is not."
---

A claim that keeps an ANY now posts one line after the claim's makes and takes
(`prologue.slot_any`, `EmitPrologueSlotAnys` in `handler/system_posts.go`):

- one ANY: "alice gained an ANY, a wild rank with no asset";
- two on one claim: "alice gained 2 ANYs, wild ranks with no asset".

It is a single line however many slots are ANYs, so a claim never posts more than
one. The wording is mine, to be read by the table as news that is not about an asset:
nothing is made or taken, and the player is told why a card of the tile did nothing.

Decide: the wording; whether it names the reason ("because Card X was made this
round"), which the claim sheet already says before the claim; whether it should be
posted at all, given the claim sheet and the picker show it first.

Screenshot: the PR's "chat lines" shot.
