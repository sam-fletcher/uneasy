---
title: "What should the Spread Rumors hide-the-source box be labelled?"
checked: "The private decisions file, 'Writing a secret' (2026-12-05): it rules the retinue's secret field's placeholder ('What is this asset helping you hide?') and its who-can-read line, and says nothing about a Spread Rumors box. Also read its 'Hidden information' entry and the live-draft rule (2026-11-16): neither names a label. Nothing read names a label for a secret's text in the Rumors hide step."
---

The hide-the-source step in Spread Rumors (`frontend/src/lib/components/plans/rumors/AfterChoices.svelte`)
now has a text box for the Secret's words, pre-filled with the sentence the server writes
("You were the source of the rumor: …"). It is labelled "What the Secret says". The label is
the builder's choice, not a ruling: the brief for the box gave no label.

What a board would settle:

- **The label itself.** "What the Secret says" names the box by what goes into it. Alternatives
  include a prompt in the retinue's style ("What is this asset helping you hide?"), which was
  ruled for the retinue's field on 2026-12-05.
- **Whether the box needs the who-can-read line** the retinue's field carries ("Only you can
  read it. Whoever takes or breaks this asset learns it."). The Rumors step already says the
  Secret is hidden under one of the actor's assets.
