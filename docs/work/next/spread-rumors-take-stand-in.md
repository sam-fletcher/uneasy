---
title: "Spread Rumors: a stand-in's take keeps the assets, and a keep-assets winner never gets them"
order: 89
---

The take route (`handler/plan_spread_rumors_routes.go`) sets `RequestedBy: player.ID` (about line
684), and the redirect to `AssetRecipientForPlan` (about line 944) only fires when the requester is
the plan's preparer. So when a Make Demands perform-steps winner asks for the take on a make, the
assets go to the stand-in, and a keep-assets winner never receives them.

The rulings already decide it: a stand-in replaces the preparer one-to-one, and keep-assets gives
its winner what the preparer would gain. So this is a bug, not a question. On a make the recipient
should be `AssetRecipientForPlan` whenever the requester acts for the preparer (`actsForPreparer`),
and a mar's take (the target-asset owner asking) stays with the requester.

Then the copy: `rumors/TakeConsent.svelte` says "<requester> wants to take these assets from you",
which would name the recipient rather than the asker. Add the case to `plans/standInLines.test.ts`
with `plans/standInFixture.ts`, and an integration test for the route.

**Model:** Sonnet.
