---
title: "Does keep-assets take the stakes a Host Festivity host wins in a duel at the event?"
checked: "Read RULINGS 'Make Demands' (Keep-assets is mechanical: for Host Festivity only the host's gains), the Host Festivity rulings, design principle 9, and the decision 'A demand on someone else's plan' (no hand on an asset that is not the preparer's gain). None says whether stakes won in a duel the host's make calls count as the host's gains."
---

A Host Festivity host who spends an earned make on "Propose a duel" starts a duel that is its own plan, with the
host as its preparer. A demand against the festivity is on the festivity's plan, not the duel's, so today the
stakes the host wins go to the host, not to the festivity's keep-assets winner
(`TestDemandAssetGains_Festivity_AHostsDuelStakesAreNotRedirected` pins what the server does; it is behaviour,
not a ruling). The red demand hand is therefore not drawn on that make: a hand promises the asset goes to the
keeper, and here it does not.

A guest can also challenge the host, so a yes has to cover stakes the host wins as the challenged, not only as the
challenger. The book's wording for this draw (p.46) covers assets gained as a result of the plan.

Should the stakes a host wins in a duel at the event be the festivity's "host gains", and go to the keeper? If yes,
the server must carry the demand onto the nested duel, and the hand goes on that pick (`host_festivity/make/challenge_duel`
in `assetGains.ts`).
