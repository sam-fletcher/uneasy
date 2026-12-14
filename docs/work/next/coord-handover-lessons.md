---
title: "Four coordinator lessons from the retired hand-overs of 2026-12-04 and 2026-12-06"
order: 360
---

The hand-overs `coord/2026-12-04.md` and `coord/2026-12-06.md` were deleted
when hand-overs became topic-scoped. Every PR and item they tracked has since
merged or been settled, and most of their lessons are now in the `coordinate`
skill (the model table, "Start everything on the owner's turn", "Facts about
the code, checked", "Every place it touches"). These four are in no skill or
decisions file. A coordinator decides, for each, whether it is still true and
where it belongs, and adds it there or drops it:

- **Small diffs can be reviewed inline.** For a settled build under about 150
  lines with no logic change, reading the diff and opening every screenshot
  yourself cost less than a reviewer subagent (about 250K tokens each) and
  found as much. Candidate home: `review-pr`.
- **A brief's threshold is a question, not a stop.** The integration-lint
  session stopped at its brief's "about 40 findings" line with 71 left, most
  from one rule. Answer the question that line raises in the same turn.
  Candidate home: `coordinate` §3.
- **An Xcode update can block `/usr/bin/git`** ("You have not agreed to the
  Xcode license agreements"). Only the owner can fix it
  (`sudo xcodebuild -license accept`); until then sessions can edit files but
  not commit, and `gh api` still reads branches. Candidate home: memory, or
  `work-session` §0.
- **Replacing SvelteKit's `pushState` with kit 3's newer API was turned down**
  (the dependency sweep, 2026-12-06): the shallow-routing overlay code stays on
  `pushState` while kit supports it, because the replacement can race the
  overlay history code. Candidate home: `docs/decisions/architecture.md`, if the
  owner agrees it is a decision.

Read both deleted hand-overs with
`git show <the commit that deleted them>^:docs/work/coord/2026-12-04.md`.
