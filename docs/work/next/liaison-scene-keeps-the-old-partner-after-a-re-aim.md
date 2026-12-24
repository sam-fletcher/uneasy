---
title: "A re-aimed liaison's scene still seats the old partner"
order: 328
---

A Make Demands keep-or-change winner can give a Clandestinely Liaise a new
partner once it is resolving. The plan's scene opened at the kickoff, with the
preparer's and the old partner's main characters (`clHandler.PlanSceneParticipants`,
handler/plan_clandestinely_liaise.go), and `demand-retarget` changes the plan's
target and its stored partner but not the scene's peers (`mdWriteAim`,
handler/plan_make_demands_leverage.go). After the re-aim the meeting is with one
player and the scene names another. Seen in an integration run of the scene's
peers; what that does to the old and new partner on screen is not checked.

Done when the scene's peers follow the new partner (or the owner rules they
shouldn't), with a test that re-aims and reads the scene.
