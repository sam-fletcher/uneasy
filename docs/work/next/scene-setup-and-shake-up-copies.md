---
title: "Scene setup and the Shake-Up: draw a watcher's view through copyContext"
order: 98
---

Round 16 says every player sees one screen in every phase: their own live screen while the game waits on
them, otherwise a 1:1 grey copy of the first waiting player's screen in that player's words. Plan
resolution, preparation and the Refresh row are now drawn that way (`copyContext`, `screenCopyOf`,
`copyGuard`; #254 finished preparation). Two screens still build a watcher's view by hand, so each change
there needs a watcher screenshot and can drift the way preparation did (three bugs in one day before #254).
#254's note (`notes/prep-copy-mechanical-1cf976.md`, "The main event's non-plan screens") looked at both:

- **Scene setup** (`SceneSetupForm`): its own mirror (`readOnly` + `draft`), natively `disabled`, with
  `viewerID={focusPlayerID}` patched in for the at-risk red. `MainEventView` wraps it in the copy switch and
  `copyGuard`, but it isn't drawn through `copyContext`.
- **The Shake-Up** (`ShakeUpView`): no copy at all. `isMyTurn`, `isMySpend` and `myTokens` read the viewer,
  so a watcher sees their own words ("Each token of yours…", their own reaction buttons), and the file has
  no `data-watching` or `copyGuard`.

Draw both as #254 drew preparation: the copied player is the one the game waits on, `viewerID` stays the
real viewer, the native `disabled` goes and `copyGuard` keeps the copy inert. Keep only what must be
decided from the real viewer (the draft relay, submit, hidden information, and a viewer's own move below
the copy), each with a comment.

**Check first, don't assume:** the Shake-Up is turn-based but players may react out of turn. Read the
Shake-Up rules and its rulings (and ADR-008) to find which reactions are a viewer's own live move: those
stay live below the copy (`data-watching='off'`), as Host Festivity's earned makes do. If a reaction's
place isn't settled there, file a question rather than choose.

Also listed by #254 and **not** in scope: the scene panel while a scene plays (`SceneDetailsPanel`), which
splits on `isFocusPlayer` because claiming is every player's own move, and the main-character choice, which
is already a copy by construction.

**Done when:** a copy-renders-the-actor's-markup test (as `plans/prepCopy.test.ts` does) covers both screens,
and the four skills' "aren't drawn through it yet" sentences (`coordinate`, `pr`, `work-session`,
`drive-plan`) are removed in the same PR.

**Model:** Sonnet, high: a seam (whose screen, whose words, whose move) across two screens.
