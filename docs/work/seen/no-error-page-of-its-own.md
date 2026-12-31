---
title: "The app has no error page of its own"
---

There is no `+error.svelte`, so a fault SvelteKit catches itself shows its bare page, outside the app's look and with
no way on.

## Sightings

- 2026-12-30 (this PR, open): a redirect whose page code threw as it was opened (made to, in a test) showed "500 Internal Error"
