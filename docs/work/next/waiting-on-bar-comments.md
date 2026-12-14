---
title: "Three comments still name the retired WaitingOnBar"
order: 350
---

Found while checking the Screen anatomy rulings against the code (#479).

The Waiting On bar went in the redesign (the open step's heading replaced
it), and no `WaitingOnBar` component exists. Three comments still describe
code in terms of it:

- `frontend/src/lib/components/shared/statusText.css` (the class namespace it
  says to keep apart);
- `frontend/src/lib/plans/resolutionData/liaise.ts` (who still owes a pick);
- `frontend/src/lib/warGate.ts` (what carries the wait).

Reword each to name what does that job now (the who-line and step heading,
or `waitingOn.ts`), after reading the code it sits beside.
