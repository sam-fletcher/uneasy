---
title: "The plan list: nothing jumps when a row opens, and larger track names"
order: 20
---

Ruled 2026-12-31: [Preparing a plan](../../decisions/screen-anatomy/preparing-a-plan.md), "Larger track names" and
"Nothing jumps when a row opens". Board: [the headings](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP2-01-G),
[a quiet row](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP2-11-quiet-G). To feel it on a phone:
[the tappable page](https://claude.ai/artifact/9USULpz7782CWyj9JqbD9t). Can run beside `preparation-forms-one-set-of-rules`: the two share only
`planPanel.css`, at different rules. That item owns `DifficultyList.svelte` and every `PrepForm.svelte`; this one edits neither, and owns
`PlanPanel.svelte`, `holdInPlace.ts` and the `.track-line` and `.column-word` rules. What the owner still has to settle for
both is one list, in that item.

**The headings** (`PlanPanel.svelte`, `plans/planPanel.css` from `.track-line`): track names and REFRESH centred, 16px,
24px above and 8px below, no `.rule`; "Rank" and "Delay" 12px, faint, sentence case, no letter-spacing.

**Holding still**
- `lib/holdInPlace.ts` does this for the profile page, but scrolls the window. On a phone the table scrolls inside
  `.scene-panel` (`MainEventView.svelte`), so it needs to be told what scrolls. Check that it is the same in the two- and three-
  column layouts.
- The focus player: hold the tapped row's head in `toggleRow`, and Refresh's. Correct the scroll after the DOM updates
  and before paint, with the browser's own scroll anchoring off.
- Inside a form, picking a target shuts the open one above it. Hold the pressed control from here, once, for every form:
  for instance one capture-phase click handler round the open row's body. No form needs to know about it.
- A watcher: when the broadcast draft changes the open plan, or changes the height of the form above what they are
  reading, **whatever is at the top of their screen and survives the change stays where it is.** Which element to hold is
  the builder's choice, but a form's row head isn't enough: if they are reading "The meeting" in Clandestinely Liaise when
  the form goes blank, the partner's peer cards above it go and the words jump.
- A watcher has at most one plan of their own open, so `readerOpen` becomes one plan and not a set. If they are reading
  the row the focus player leaves (scrolled past its title, or its "About this plan" is open), it becomes that plan.
  **Nothing they are reading moves**, half-way down a form included.
- Their own plan draws its form too, inert and blank (`prepDraft: null`). Today a row they open has no form. Blank is a
  draft for the owner to confirm; keeping the focus player's old picks would need a second copy of the shared draft.
  - **`preparation-forms-one-set-of-rules` merges first.** Until it does, Spread Rumors drawn with no draft says "alice is
    preparing the rumor.", which is wrong when alice is on another plan. That line is expected here; don't edit the form.
- No line for watchers says which plan is whose. If the reading test grows past a small change, stop and say so: the
  owner accepted it on that condition.
- The tappable page behaves this way, but its forms are pictures of the built ones and never go blank.

**A watcher sees** the same list, faded, with "Rank" and "Delay" as the focus player has them: the focus player's plan
open, and at most one of their own. Their page never moves by itself.

**Verify** in Safari on the iPhone simulator with real taps, not only Chromium: a row opened with another open above it;
the last plan; the first plans tapped low on the screen (they may still move); a watcher part-way down a form when the
focus player opens another plan.

**Style docs.** Three lines describe a sub-heading and need the 16px track name: `docs/STYLE_GUIDE.md` (the `--text-label`
row), `docs/style/components/README.md` (`subHeading.css`) and `docs/style/colour.md` (deep gold as text). The fourth, in
`docs/style/components/play-steps.md`, belongs to `preparation-forms-one-set-of-rules`, which writes this exception too.
