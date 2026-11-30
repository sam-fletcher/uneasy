---
title: "Retire .action-btn.small, the one button under the 44px floor"
order: 62
---

`.action-btn.small` (36px, `shared/actionButton.css`) is the last button recipe under the touch floor.
Its three users are the prologue's closing stage (`phases/prologue/ClosingStage.svelte`: the take-a-title
button, its second use and "Open Retinue"). Move them to the normal 44px button, check the closing stage
at 375px, then delete the class and the sentence about it in `docs/STYLE_GUIDE.md` (Buttons).
