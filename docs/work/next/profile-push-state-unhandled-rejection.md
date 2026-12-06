---
title: "Profile page: catch a failed push-state read"
order: 315
---

`frontend/src/routes/profile/+page.svelte` loads the notification row with
`void getPushState().then((s) => { pushState = s; })` and no `.catch`. The other
two calls to `getPushState` in the same file catch (`.catch(() => {})` and
`.catch(() => pushState)`). `getPushState` can reject: it ends in
`registration.pushManager.getSubscription()`, which is not guarded. A failure
there is an unhandled rejection, which the e2e fixtures also fail a test on.

Found when ESLint's `no-floating-promises` was added (the call is now `void`,
with no behaviour change, so as not to hide the fault from the fixtures). Fix:
add the same catch the other two have, so the row keeps its last state. Check
what the row should show when the read fails (the other two keep the previous
state).
