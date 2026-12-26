---
title: "A month after notification help ships: how many players in live games have no device on?"
order: 310
blocked: next/notification-test.md
---

The owner's test for adding a second channel ([Notification help](../../decisions/notification-help.md)): **more than one in five.** Then email
(needs a custom domain) or Discord private messages goes to the owner as a question.

Count accounts seated in a game that has started, hasn't ended and isn't archived; of those, the ones with no row in `push_subscriptions` or with the
account's switch off. One read-only query, run by the owner in production. Give the numbers, not names, with the counts of `subscription_gone` beside them.
