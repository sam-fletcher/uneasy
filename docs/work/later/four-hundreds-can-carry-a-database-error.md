---
title: "Stop a refusal carrying a database error's text"
order: 321
---

**Rare:** needs a database failure.

The 500 answers no longer carry an error's text (`server_error_guard_test.go`
holds them to it). Four routes still turn an error that can be a database error
into a 4xx whose body is that error's text, which the client shows the player
verbatim (`apiFetch`), so a driver's error can still name the database, its user
and its host:

- **Host a Festivity, three sites.** `hfApplyOption` writes (`create rumor: %w`,
  `transfer asset: %w`, `claim peer: %w` and the rest in
  [plan_host_festivity_options.go](../../../handler/plan_host_festivity_options.go)),
  and its callers answer any error it returns as a 400 built from `err.Error()`:
  [plan_host_festivity.go](../../../handler/plan_host_festivity.go) (the guest's
  choice) and [plan_host_festivity_routes.go](../../../handler/plan_host_festivity_routes.go)
  (the host's mar, the host's make). A refusal in there is an honest 400 ("rumor
  text is required"); a failed write is not.
- **Spread Rumors, make-choice.** `srHandler.CheckChoice`
  ([plan_spread_rumors.go](../../../handler/plan_spread_rumors.go)) returns the error
  of `srIsMarActor`, a read. `MakeChoice`'s gate
  ([plan_resolution.go](../../../handler/plan_resolution.go)) answers any
  `CheckChoice` error that is not an `httpError` as a 409 built from `err.Error()`.
  `stop-a-failed-read-letti`'s work on the checks before writes may reach it first.

Not affected, read through: `CanComplete` and `ValidateChoices` take no database
handle, so a refusal built from their text is the validators' own words, and the
other `err.Error()` uses in 4xx answers wrap pure parsers (`parseLimit`,
`requireOneMarginalia`, `validateChooseRequestBody`, `rpFor`, `ShakeUpOption`).

The fix is the 500 one: where the callee returns a failed read, return a plain
error and let `respondHTTPErr` answer it (it logs the cause and says
`serverFailedMsg`), and keep the 400 for the callee's own refusals, which means
giving those an `httpError`. A source check like `server_error_guard_test.go`
would need to know which errors are refusals, so it is probably not worth one.
