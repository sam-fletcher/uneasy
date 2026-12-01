# The game waits on one step at a time

## What changed and why
Five places let two different steps be owed at once, so Waiting On (and the turn notification)
named players for different things and a watcher had two steps to read. Each is now a sequence:
the server refuses the second step with a 409 that says why, `ResolvingWaitees` (or the war gate)
names only the step in front, and the panel draws only that step. One commit per plan.

| Plan | Before | Now |
|---|---|---|
| Propose Decree | joiners could join/decline while the preparer was drafting | `join-council` / `decline-council` refused until `start-debate`; preparer alone first, then the undecided joiners, then the signatory |
| Seek Answers | only a second ask waited; the asker's other picks ran beside the question | `break-resource`, `reveal-secret`, `declare-truth`, `seek-forfeit-step` refused while a question is out; the target alone is owed |
| Host Festivity | guests rolled on while the host owed an insisted mar | `guest-roll` (roll and opt out), `insist-host-mar`, `challenge-duel` refused while a mar is unchosen; the host's slot (or the Make Demands stand-in) alone |
| Spread Propaganda | the counter's interferer was named beside the parent's actor | `sp-cast-roll` / `sp-decline-counter` on the counter refused until the parent owes no step; the parent's actor alone, then the interferer alone |
| Make War | one payer per war when two owed | the older war (lowest id) pays first: `pay-battle-cost` / `propose-peace` in a younger war refused; one payer (or one war's voters) in all; the row state's `war_id` is that war |

Choices that are mine, not the owner's (each is in its commit message too):
- **Seek Answers:** `seek-forfeit-step` is refused with the rest. It is the actor's move too.
- **Host Festivity:** the pause does not block the host's own earned makes (the item says nobody
  else is owed them), nor a guest finishing a roll begun before the insist, so a game parked
  mid-roll can conclude it. The active roller stays first in Waiting On; the host follows.
- **Spread Propaganda:** the counter plan is still created when the mar is committed and only its
  two routes are gated, rather than creating it when the parent's last step lands. That would put
  plan creation in the shared completion path another piece is editing.
- **Make War:** `propose-peace` and `vote-peace` in a younger war are refused with the payments
  (proposing is the proposer's cost-of-battle choice; a vote there would be nobody's turn, since
  Waiting On names only the older war). A proposal parked open in the younger war gets its voters
  named, and may be voted on, once the older war is settled. The war panel shows its voters why.
- `WarStateResponse` gains `waits_on_older_war`, so a younger war's sheet says it waits and shows
  its payer no form, and `warGatePlans` surfaces only the war whose turn it is.

Step headings that named two asks at once went with the state: Decree's "form the council" is now
"state the decree", and Seek Answers' "the question and the picks" is just "answer the question".
`questions/step-label-two-asks.md` is trimmed to the one place that still has one (Make
Introductions' mar), not deleted: its table and text now describe only that row.

**For `watcher-copies-show-options`:** it waits on this merge. Both touch `ProposeDecreePanel`
(this piece gates the joiners' step on `debateStarted`; that one removes `PendingDeciders`'
greyed pickers, which stay as they were here).

## How it was verified
- **Integration tests, one per sequence**, each failing against the old handlers and passing now
  (checked by restoring `HEAD`'s handler files and running them; all seven went red):
  `TestProposeDecree_JoinersWaitForTheDebate`, `TestSeekAnswers_QuestionPausesThePlan`,
  `TestHostFestivity_InsistedMarPausesTheEvent`,
  `TestSpreadPropaganda_CounterPropWaitsForTheParentsSteps` (+ `…WaitsOnTheStandIn` for the Make
  Demands stand-in), `TestMakeWarHTTP_TwoWars_PayOneAtATime` and
  `TestComputeRowState_AwaitBattleCost_NamesTheOlderWarOnly`. Old tests that encoded the parallel
  order were rewritten to the new one, not loosened.
- `make check-fast` and `make test-integration` (a private database, the whole suite) pass.
- **e2e**, against this branch's own server (`make build`, port 8173, a private database):
  `propose_decree`, `seek_answers`, `host_festivity`, `spread_propaganda`, `make_war`,
  `play_steps`, `plan_rows`, and, for the shared war-gate, festivity, seek and cost-of-battle
  pieces, `make_demands`, `reaim`, `table_shell`, `checkbox`, `chat`, `scenes`,
  `spread_rumors_open_blank`, `spread_rumors_secret_draft`, `public_record`, `finished_lines`:
  all pass. Specs that built the old parallel states were rewritten
  (Decree's council spec and its phone-width check, Seek Answers' question spec, Festivity's lock
  and insist specs, Spread Propaganda's counter spec); one Festivity spec that needed an unchosen
  mar and an open roll together is dropped, as that state can no longer arise. Nothing new was
  added to `make_war`: its specs pass unchanged, and the two-war order is held by the integration
  test.
- **Looked at, 375px, as each player** (`drive-plan`, `shot.mjs`): Decree before and after the
  debate (preparer, a joiner, a bystander); Seek Answers with a question out (asker, target,
  bystander) and after the answer; Festivity with an insisted mar (host, guest, the insister);
  Spread Propaganda's counter with the parent owing (preparer, interferer) and after; Make War's
  younger war's sheet (a payer in it, the older war's payer). The two-war state was made by
  inserting a second war row into the private database by hand, since the helpers only declare
  one war per game.

## Behaviour changes to look at before merging
**Games parked mid-step when this deploys**, checked against each plan's states. None wedges:
the step in front can always be taken by the player Waiting On now names.
- **Propose Decree.** A joiner who already joined or declined before the debate keeps that
  decision. A joiner who hadn't is refused until the preparer opens the debate (they could act
  before); Waiting On drops them for the preparer, then names them again. They are notified when
  it becomes their turn, not before.
- **Seek Answers.** A game with a question out and the asker still owing picks: the asker is
  dropped from Waiting On and refused until the target answers or vetoes. Their open "declare a
  truth" form disappears for the length of the wait. After an answer or a veto they are owed as
  before.
- **Host Festivity.** A guest's roll or opt-out is refused at once while any insisted mar is
  unchosen, and Waiting On names the host's slot alone. A guest already mid-roll finishes it first
  (still first in Waiting On), then the host is owed. Two insists already queued are settled one at
  a time, as before; a third guest can no longer insist until both are.
- **Spread Propaganda.** A counter already created while the parent still owes a step waits for
  it: the interferer is refused and dropped from Waiting On, and named once the parent's last pick
  is performed or forfeited. A counter already rolled is untouched.
- **Make War.** A row where both wars owed and some payments were made: the older war's remaining
  payers are owed first; the younger war's payers (including one already named) are refused until
  it is settled. Payments already made stand. A proposal open in the younger war can still be
  voted on; it holds nobody's turn until the older war is done.

## Open questions for the owner
The calls above are mine; each, with a recommendation, is in `questions/one-step-at-a-time-calls.md`, which
also asks whether Make Introductions' mar is a sixth place and whether Festivity's IOU holders count as one step.

## Noticed, not fixed
- The dead "not ended by this" wording for a declined counter (`counterParentLine`,
  `propaganda/PreRoll.svelte`, `EndsNote.test.ts`): filed as `next/dead-counter-declined-branch.md`.
- `.claude/skills/work-session/SKILL.md` §3 still says `ResolvingWaitees` "adds to the acting set;
  it doesn't replace it", which this PR deliberately narrows. Not edited here; the owner or
  coordinator should reword it.
- `mwEarlierWarOwesCosts` runs one extra query set per war state and per payment. Two wars on one
  row are rare, so it is not cached.
