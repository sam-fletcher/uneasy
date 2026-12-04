---
title: "Drop the Shake-Up snapshot's legacy empty adjustments and passes arrays"
order: 190
---

The sealed-round change kept `adjustments` and `passes` in `GET /shake-up`'s `open_spend` as empty
arrays, so a tab still on old code across the deploy doesn't throw on a missing field. Once that
release has been live for a while, delete them from `openShakeUpSnapshot`
(`handler/shake_up.go`, around the comment that explains them). Check the removed
`/shake-up/adjust` and `/shake-up/pass` routes' 404 handling at the same time.
