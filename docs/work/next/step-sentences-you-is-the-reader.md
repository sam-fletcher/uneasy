---
title: "Step sentences on demanded plans: the option names and one heading still say \"your\""
order: 122
after: next/keep-assets-follows-what-the-plan-sets-in-motion.md
---

The step sentences already follow [design principle 10](../../design-principles/10-you-is-the-reader.md): a fact
about whose something is names the player, and `shared/PlayerName.svelte`'s `reader` (or a `{Name}` slot drawn by
`shared/SlotText.svelte`) reads "you"/"your" to that player. What is left sits in files another change was
editing at the time. See [A demand on someone else's plan](../../decisions/screen-anatomy/a-demand-on-someone-elses-plan.md).

**What to build**, in `frontend/src/lib/components/plans/`:

- `shared.ts`, one version each of these option texts, with a name slot:
  - Exchange Courtiers, Make "Messy": "The target will break one of {preparer's} assets."
  - Spread Propaganda's Mar: "A peer leaves {preparer's} retinue (give to another player)", "Keep {preparer's}
    head down — next plan cannot involve esteem", "Word of {preparer's} laughable ideas gets around — break one of
    {preparer's} assets".
  - Every place that draws them has to fill the slot (`propaganda/PickOptions.svelte`, the courtiers picker,
    `MakeMarPicker`). The records built from `summary` stay as they are.
- `festivity/HostChoosing.svelte`, the heading "Your extra Makes": the preparer's name with `reader` and
  `possessive`, the same as "{preparer's} Mar" in `festivity/HostPendingMar.svelte`.

**Done when** no sentence on a demanded plan's step has a second version for a stand-in, or says "your" of
something that is the preparer's to a stand-in; and no sentence was made passive to get there.
