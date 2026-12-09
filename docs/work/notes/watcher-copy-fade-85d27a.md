# watcher-copy-fade-85d27a — hand-over note

Branch `claude/watcher-copy-fade-85d27a`. Builds the tracker item `watcher-copy-fade` (deleted): a watcher's copy
keeps the actor's own colours and is muted as a whole by `filter: grayscale(.5)` and `opacity: .8`
(ruling: "Watching and handing off", 2026-12-08). CSS and markup only; no server change.

## What changed and why

- **`app.css`.** The text-token re-pointing on `[data-watching='true']` and `'off'`, and the two `.notice-text`
  rules, are gone. The two numbers are tokens (`--watching-grayscale`, `--watching-opacity`). The fade is **one
  selector**: it fades the *topmost boxes of a copy that hold no part of the viewer's own*. `[data-watching]`
  stays `display: contents` (a filter does nothing on it), so the fade lands on the container's **children**,
  which remain items of the parent's flex column, so the gap holds (the Shake-Up's TOKEN POOLS gap is checked).
  Where an own part sits inside a copy, the fade moves down to its siblings along the way to it.
  *Why this mechanism and not a class on the siblings or a split wrapper:* the own parts are nested at arbitrary
  depth (inside a plan panel, inside `ResolvingCard`'s wrapper); a class would have to be set on every sibling at
  every level in every panel, and would be forgotten for the next panel. The selector needs no change to any
  component and a new own part is one attribute.
- **Own parts are `data-watching='off'` or `data-own`.** `data-own` is new and sits on the **who-line** in
  `StepHeading`. The item said only the Prologue's who-line sits inside the copy's wrapper. It sits inside the
  wrapper everywhere: the who-line and the step label are one `<h2>`, and every copy's wrapper holds the heading
  (`ResolvingCard`, scene setup, the Shake-Up, the Prologue's page heading). Marking the who-line `data-own`
  (the label beside it fades, the `<h2>` is not faded) fixes all of them at once; there was nothing to move out.
- **Removed:** `lib/watchingColour.test.ts` and all 83 `/* copy-keeps: … */` markers (40 files). The
  `CostLine` `grey` prop (and its three `grey={copy}` call sites in `ShakeUpView`) is gone too: it recoloured the
  spender's pips faint in a copy, which would dim them twice and break "the actor's own colours".
- **Guards (each shown to bite):**
  - `watchingCopy.test.ts` "the recipe in app.css": the fade is one filter and one opacity from the tokens, it
    names no colour, it is on children only, it never lands on a box that holds an own part (or on an own part, or
    inside one). Removing the `:not(:has(own))` exclusion from the selector fails it.
  - `watchingCopy.test.ts` "nothing position: fixed opens inside a copy": every file that declares it is named
    (RetinueSheet, which portals to `<body>`, and `modalShell.css`), as are the files that draw the modal classes.
    Adding `position: fixed` to another component fails it.
  - `tests/e2e/helpers/fadeAudit.ts` (`expectFadeSound`) is the browser half: on a real page, no faded box holds an
    own part, none is faded twice, no word of a copy is without a fade (a `display: contents` child would leave
    one looking live), no fixed box sits under a faded one. It fails on `main`'s build (no fade) and passes on
    this one. It runs in the Prologue, scene setup, preparation, Shake-Up, Host Festivity, scene-details and
    roll-footer copy specs.
- **Docs:** `docs/STYLE_GUIDE.md` "A watcher's copy" rewritten; the other mentions of the old grey updated.

## How it was verified

Against this branch's own server (a build on :8192, private database): unit suite (`vitest`), and Playwright
at 375px, two or three players, actor beside watcher, with before shots from `main` (:8080, the grey copy):
Prologue choosing, ordering and declare (a player with no ANY card), a plan resolution and the Host Festivity
earned makes (an own part inside a copy, unfaded), scene setup, preparation, the Shake-Up (rolling, announce,
pay) and its TOKEN POOLS gap. See the PR for the shots. `make check-fast` passed. The full e2e suite (375
tests) passed against this branch's server; later edits (the `CostLine` change, the added audits, a new spec)
were covered by re-running the Prologue, Shake-Up, Host Festivity, scenes, roll-footer, preparation, scene-setup,
Make War, Clandestinely Liaise and main-character-choice specs on the final build (81 passed). `expectFadeSound`
now also runs in the War-gate takeover (cost of battle and the proposal vote), the War delay-reveal takeover,
the Liaise delay-reveal takeover (a copy with the viewer's locked ballot inside it) and the main-character-choice
copy. No existing spec reached the last, so `main_character_choice_copy.spec.ts` is new (it takes a player's
main character with `/api/dev/take-asset`). Round 3 ("fade only"): the unit guard now fails any `[data-watching='true']` style outside the fade rule, and
checks that each look rule keyed on `[aria-disabled='true']` excludes `[data-copy-inert]` (see below); the full
e2e suite then ran against this branch's server (the one stale assertion in `prologue_copy.spec.ts`, which
expected a recoloured button, was rewritten to expect the actor's own paint, and that spec passes). Not run against this code: the integration suite (no Go changed).

## Behaviour changes to look at before merging

- Every copy now reads as the actor's screen at 50% grey and 80% opacity; the heading gold is gold, muted.
- The who-line ("Waiting on ▲ bob") and every `off` block are at full colour inside a copy.
- A tab open on old code keeps the old grey until it reloads.
- A copy's buttons, done buttons, option cards, chips and checkboxes are drawn exactly as the actor sees them; only
  the fade dims them, and they stay inert through `copyGuard`. This amends the older "drawn, greyed out" ruling
  (owner, 2026-12-08). A genuine disabled state the actor's screen also shows is unchanged.
- The accepted contrast cost (faint text ~4.2:1 on the page, 3.9:1 on a card) is the owner's.

## Open questions for the owner

None.

## Noticed, not fixed

- `copyGuard` marks the controls it blocks with `aria-disabled="true"`, and several look rules were keyed on that
  attribute, so they recoloured a copy's controls as if disabled. They now carry `:not([data-copy-inert])`
  (`data-copy-inert` is set by `copyGuard` beside `aria-disabled`). Hover rules were left alone: an inert control
  shows no hover. A new control with an `[aria-disabled]` look rule needs the same exclusion; the unit guard
  catches a miss on the shared stylesheets.

- `--color-text-gold` and `--color-theirs` were tokens of their own only so the old switch could push them
  down; they are now plain aliases (`--color-accent`, the secondary shade) with no separate job. Folding them
  back touches many files, so left.
- `PrologueView.svelte`'s `watchingCopy` doc comment says the copy is "never true for declare or closing", but
  declare is a copy for a player with no ANY card (the e2e spec says so).
