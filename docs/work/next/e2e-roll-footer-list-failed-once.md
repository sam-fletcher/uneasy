---
title: "Find why the roll footer spec missed a \"no dice left\" line once"
order: 318
---

[roll_footer.spec.ts](../../../frontend/tests/e2e/roll_footer.spec.ts), "a
player with no dice left watches the first waitee's grey copy", failed once in
a full local run on 2026-12-15 while the integration suite was also running: on
the roller's page the roll's list never showed "carol · interfere · no dice
left" within 5 seconds, though carol's leverage rows were there. It passed 4 of
4 on its own right after. It may be load, or the roller's page may miss the
update.
