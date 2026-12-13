---
title: "Centre the main button that finishes each step in the Play pane"
order: 355
---

Ruled by the owner on 2026-12-12, on the "Laws, rumours and tones while
writing" design board. The ruling is in the private decisions file (Screen
anatomy, "A Play step's final main button is centred"). It settles the
question `main-button-placement`.

**Ruled:**

- The button that finishes a step in the Play pane sits centred under the
  step.
- The step button row (`.step-actions`, a main button with its way out
  beside it) is unchanged.
- Exceptions are buttons that finish only part of a step, not the whole
  step; the asset creation panel's is the owner's example. List every
  exception you find in your note for the owner.

Today, a lone main button sits at the left on the plans' steps (Spread
Rumors, "Open the debate", "Declare truth"), at the left on the scene's
steps ("Begin Scene", "End Scene"), and at the left in the Prologue. It is
centred in the Shake-Up and full width on the roll.

**Build:**

- Sweep the Play pane's steps for `action-btn primary` buttons that stand
  alone and finish their step.
- **Centre them through the Play step's container, not `.action-btn`.** A
  change to `.action-btn`'s own `align-self` (`shared/actionButton.css`)
  would also move the sheets' buttons, which stay as they are.
- **A step with several buttons (build guidance):** the last one, which
  finishes the step, is centred. Buttons that act inside the step keep
  their place. List any case you're unsure of for the owner.
- Sheets (the claim sheet, the retinue) are not the Play pane and keep their
  buttons. Name any you think should follow, as an owner question.
- The roll's full-width button is not a lone button in a step's form. Leave
  it unless the owner says otherwise.
- **Re-run the "Laws, rumors and tones" link's placement test** after
  centring, if `record-peek` has landed. The link sits under its field at the
  right, and moves left when it would sit directly above a control. The
  decree's link stayed right only because its button was at the left
  (`LR5-03`); a centred button may now reach under it.
- Screenshot every changed step at 375px, before and after.
