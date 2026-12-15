---
title: "Keep the join page's error mark beside its words"
order: 320
---

On the join page a failure draws the danger mark at the left edge while the
words are centred, so at 375px the two sit far apart
([+page.svelte](../../../frontend/src/routes/join/[code]/+page.svelte): the
page centres its text, and `ErrorText` lays the mark out at the start of a
full-width row). [errors.md](../../style/errors.md) has the mark beside the
words.
