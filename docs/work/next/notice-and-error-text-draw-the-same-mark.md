---
title: "Notice and ErrorText lay out the same mark and words twice"
order: 332
---

[Notice.svelte](../../../frontend/src/lib/components/shared/Notice.svelte) and
[ErrorText.svelte](../../../frontend/src/lib/components/shared/ErrorText.svelte)
each lay out a tone mark beside its words in their own `display: flex` rule,
with their own `align-items`, mark box and word span. They differ in one place
that matters: ErrorText sets `text-align: start` on its row (from the join page
fix), and Notice does not. Notice has the same latent fault that ErrorText had
(a wrapped line takes its parent's centring), and it is safe today only because
no Notice sits inside a centred parent. Checked by file, not by site: none of the
files that use Notice centres its text, but that is a check of today's
markup, not a rule.

Worth one shared layout: ErrorText could render through Notice (`tone="danger"`,
with `live` for `role="alert"`), so the alignment, the mark's one-line box and
the gap live in one place. Keep `variant` and `extra` on ErrorText as they are:
the page and panel colours come from the callers.
