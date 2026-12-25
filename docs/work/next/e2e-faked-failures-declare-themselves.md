---
title: "Move the e2e allow-list's faked failures to expectFailedRequest"
order: 367
---

`frontend/tests/e2e/allowedConsoleErrors.ts` is at its cap of eleven, and several entries were merged only to fit
under it. Entries for a failure the spec fakes itself (a `route.fulfill` with a 4xx or 5xx, a `route.abort()`)
can call `expectFailedRequest` (`fixtures.ts`) in the test that causes it instead: it is narrower, counts its
lines, and fails when the failure stops happening, so a stale one is seen. Entries for what a spec cannot name or
count (the socket that cannot connect, a refusal that may or may not happen) stay. Move one spec at a time and run
it; `docs/development/e2e-tests.md` says how to declare one.
