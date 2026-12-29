---
title: "Plans: a slow answer clears the words you've typed since"
order: 31
---

Occasional: a slow answer on a live connection. You owe two truths and send the first. The table's update arrives before
the answer and empties the box, so you start on the second. Then the first answer lands and clears what you've typed,
with its saved copy.

After `answered()`, these clear without asking whether the words are still the ones sent:

- `plans/seek/DeclareTruth.svelte` (`sent()`), and look at `AskQuestion`, which has the same shape;
- `plans/festivity/HostChoosing.svelte`, where the next Make's pick goes too;
- `plans/rumors/AfterChoices.svelte`, the hidden source.

A failure already clears only unedited words (`sentUnlessEdited`).

**Done when** a success does the same in every form that uses `UnansweredMove`, with a test per kind of draft: send,
update, type, late answer, words kept. While there, the header of `lost_answer_forms.spec.ts` says "one test per family
of forms", which isn't so. Found by re-reviewing #635. It was reproduced on the draft modules, not in a browser.
