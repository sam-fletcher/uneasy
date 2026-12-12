---
name: pr
description: Open or update a pull request in this repo. Use when a piece of work has passed its verification and is ready for review, and whenever writing or revising a PR body.
---

# Opening a pull request

A work session opens its PR **as a draft** once the `work-session`
verification bar is met. The coordinator reviews it (the `review-pr`
skill) and marks it ready; the owner reviews and merges. Nobody else merges, and
nobody enables auto-merge — a hook blocks `gh pr merge` and pushes to `main`.

## 1. Push

- Your work is committed on your own branch as the `commit` skill
  describes, rebased on `origin/main` (`work-session` §6), and
  `git status` is clean.
- `git push -u origin <branch>`.

## 2. Write the body

Write the body to `pr-body.md` in your scratchpad, with any screenshots
beside it, then fill in this template:

```markdown
## Why

<one or two sentences: the problem, in players' or developers' terms>

## Summary

<the smallest visual that makes the change clear>

## Evidence

<before and after>

## Merge danger

**Door:** <one-way or two-way> — <why>
**Blast radius:** <one or two words> — <what could break, for whom>

## For the owner

<behaviour changes to look at, open questions, what wasn't verified;
link the hand-over note for the full record>
```

Skip preambles and keep prose brief. Use the game's own terms (plan, row,
make, mar, the Waiting On bar), not invented ones.

### Why

The owner is learning web development from these PRs, so lead with the
reason for the change, not a list of files. One or two sentences.

### Summary

Pick the smallest view that makes the key point clear. Usually one; several
only when the change has distinct parts.

- **Call tree** for server control flow:
  ```text
  ComputeRowState
    miHandler.ResolvingWaitees   # now adds the demanded winner
  EmitSystemPost
  ```
- **Component tree** for UI structure, with the state that matters:
  ```text
  <PlanPanel>
    <MakeIntroductionsPanel>   isPreparer || isDemandWinner
      <ArrivalForm>
  ```
- **Pseudocode** for a rule or algorithm.
- **Shallow file tree** for a refactor or a new set of files.
- **Mermaid sequence diagram** for a flow between browser, server and other
  players over WebSocket.
- **`diff`-fenced sketch** when the shape already exists and the point is
  what changed — of a call tree, component tree or file tree, not raw code:
  ```diff
   <PlanPanel>
     <MakeIntroductionsPanel>
  -    <CompleteButton>
  +    <ArrivalForm>   shown to the preparer or the demanded winner
  ```

Put each visual beside the sentence it supports. Show only the calls,
components, files and states the reviewer needs.

### Evidence

Show **before and after**.

- **Screenshots** are best when the change is visible: take them at 375px,
  before and after, of the screens `work-session` §4 says to look at. Reference
  them in the body as
  `![Make War, defender's view, after](./after-defender.png)` and let
  `scripts/pr_images.py` upload them (step 3). Never commit screenshots to
  the branch.
- **Lay the screenshots out so they compare at a glance** (owner,
  2026-11-30). With more than one shot, never put one per line: that
  splits a pair the owner wants to compare. Before/after columns usually
  work best (a table with a Before and an After column, one row per
  viewpoint). Up to 4 shots fit on one line and can still be read without
  opening them; that's an upper limit, not a target. Choose the layout that
  fits the work, caption what each row or column shows, and attach only
  the shots that show a difference.
- **Give every column of a screenshot table the same width** (owner,
  2026-12-09). In a markdown table, GitHub sizes each column to its
  content, so a caption column of a sentence or two takes most of the width
  and shrinks the screenshots (430/179/172px on #406). A markdown table
  can't set a width, so write the table in HTML and give each header cell
  `width="<100/columns>%"`. Write each image as the placeholder pair
  `<a href="./name.png"><img src="./name.png" alt="…"></a>`; the script puts
  the upload's URL in both:

  ```html
  <table>
  <tr><th width="33%"></th><th width="33%">Before</th><th width="33%">After</th></tr>
  <tr><td>Round 1, nobody has claimed (bob)</td>
  <td><a href="./before-r1.png"><img src="./before-r1.png" alt="Picker, before"></a></td>
  <td><a href="./after-r1.png"><img src="./after-r1.png" alt="Picker, after"></a></td></tr>
  </table>
  ```
- **Tests** next. Name the test, and show it failing without the fix and
  passing with it — the `work-session` "prove it bites" step already
  produced this. A short excerpt of the output, not the whole log.
- Say plainly what did **not** run against this code (an e2e spec, a
  viewpoint, a player count).

### Merge danger

`main` deploys straight to live games, so judge this against games that are
mid-play when the deploy lands.

**Door.** A two-way door can be walked back by reverting the PR. A one-way
door can't. One-way doors in this project:

- A **database migration**. It applies on server start, and a revert
  doesn't undo it — a new migration does.
- A change to the shape of stored state (`resolution_data`, plan prep
  data) that games already hold.
- A change to a **WebSocket payload or API response** that a tab left open
  across the redeploy will still receive.
- **Hidden information** reaching a player who shouldn't see it. It can't
  be un-seen.

**Blast radius.** Which plans or phases, which player counts, every game or
only games in a particular state, mobile layout, the action log.

### For the owner

Behaviour changes worth a look before merging, open questions (each also
gets a file in `docs/work/questions/`), and anything noticed but not fixed. Link the hand-over
note (`docs/work/notes/<branch>.md`, the branch name without `claude/`) rather than repeating it.

## 3. Check, then create

**This repo is public.** Before creating, read the body once more for:
rulebook text reproduced at length; anything from the private
folder (rules files, design principles, ADRs, private notes); real player
names or emails in screenshots. Dev-seeded games only.

```bash
gh pr create --draft --base main \
  --title "<what changes, under 70 characters>" \
  --body-file <scratchpad>/pr-body.md
```

The title says what changes, in plain words — never the branch name.
End the body with the attribution line your instructions give.

With screenshots, then upload them:

```bash
python3 scripts/pr_images.py <n> <scratchpad>/pr-body.md <scratchpad>/after-defender.png …
```

If it stops before uploading, nothing was posted; if it stops after, its
message says what the PR's body was left as. Fix the cause and run it again. To revise the body later, edit `pr-body.md` and
run it again with all the images (it uploads each time); without new images,
`gh pr edit <n> --body-file` posts the file as it is, so keep the URLs in it.

## 4. Report

Put the PR URL in your final message.
