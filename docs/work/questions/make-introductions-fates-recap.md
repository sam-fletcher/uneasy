---
title: "Make Introductions mar: keep the running list of fates given so far?"
checked: "RULINGS · Make Introductions (the mar runs in order; no closing summary of the fates), Plans in general (one step at a time), DECISIONS · 'A screen is ordered by the decision it asks for' (a recap goes under the main button), STYLE_GUIDE. The ruling names only a *closing* summary; none says whether the running list shown during the fates step stays."
---

During the fates step the panel used to list each fate already given above the next form
("Lady Vane — Another retinue (awaiting marginalia)"). The 2026-12-02 ruling says there is no
closing summary of the fates, since each is logged as it is settled. PR #245 removed the running
list too, reading the ruling as covering it: the fates already used are still shown as struck-through
chips, and the log has each one.

Should the fates step keep the running list of fates settled so far, or stay without it? If it stays,
the list is one revert in `MarFates.svelte` (the panel commit of PR #245).
