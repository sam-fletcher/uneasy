# Errors

Decision history in `adr/ERROR_HANDLING_PLAN.md`. Four rules.

**1. A load error and an action error never share a variable.** They have
different lifetimes, and conflating them forces bad behaviour in both
directions — the bug that produced this section.

| | load error | action error |
|---|---|---|
| means | the screen has no data, or stale data | one control the player used failed |
| lifetime | sticky | until the player tries again, or its step ends |
| cleared by | a **successful load**, and nothing else | the next attempt at that action, or a new step |
| renders | where the missing content would be (top of the view) | next to the control that raised it |

The clear goes at the **end of the success path**, not on entry: clearing on
entry blanks the message mid-flight, so a *failed* retry looks like it did
nothing. Worked examples: `loadGameState` in
`routes/table/[id]/tableLoad.svelte.ts`, the Tones sheet's `error` in `lib/tones/toneSheet.svelte.ts`, `loadError` / `actionError` in
`PrologueView.svelte` and `ShakeUpView.svelte`.

A load error is held back, not cleared, while a move is out, or while the line
beside a move's button says the same words, so that one lost connection draws
one line (`speaksFor`: reveals, a duel's steps and a war's delay vote).

A screen that changes step under the player files an action error under the
step it was about (`lib/plans/stepError.ts`), so the line isn't drawn over the
next step: the plan panels do this, and `ShakeUpView`.

**2. Put the message where the player is looking.** A message rendered under
the page header while a modal is open is painted *underneath* that modal —
every dialog in this app is a fixed, scrim-backed overlay. A control inside a
sheet, modal or panel needs an error slot inside that same surface. Existing
slots to reuse before adding one: `ResolvingCard`'s `error` prop (the plan
tree's slot, used by 10 of 11 panels) and the `setError: (msg) => void` prop
the `war/` sub-components take to lift their message into the parent panel.

**3. Render through `ErrorText`, never a raw `<p class="error-text">`.**
It carries `role="alert"`, which cannot come from CSS and which these
messages need — they are almost always *inserted* after an action. It draws
a danger notice, not bare red text: the danger mark sits beside the words, in
the danger colour, so a message is read as a notice even by someone who can't
tell the colour apart. Two variants, matching the two class namespaces (kept distinct because the
`plans/` tree has its own unscoped `.muted`; see `statusText.css`):

```svelte
<ErrorText message={loadError} />                    <!-- .error-text  -->
<ErrorText message={prepError} variant="panel" />    <!-- .res-error   -->
<ErrorText message={error} extra="inline" />         <!-- extra classes -->
```

Because the element belongs to `ErrorText`, a parent's scoped CSS no longer
reaches it — style `extra` classes through a scoped ancestor with
`:global()`, e.g. `.table-page :global(.error) { … }`.

**4. A swallowed error carries a comment saying why.** Silent `catch {}` is
often right — a failed background refresh should leave a working page alone
(`refreshTables` in `routes/profile/+page.svelte`), and WS-backed refetches
are eventually consistent anyway. But the reasoning has to be on the page, or
the next reader can't tell a decision from an oversight.
`designTokens.test.ts`-style guard: `errorHandling.test.ts` fails the unit
suite on an uncommented empty catch.

The message itself comes from the server wherever there is one — `apiFetch`
throws an `ApiError` whose `message` is the handler's `{"error": …}` string,
already written for players. Branch on `err.status`, never on the message
text. The `'Could not …'` fallback in each `catch` is only for the case where
the throw wasn't ours.
