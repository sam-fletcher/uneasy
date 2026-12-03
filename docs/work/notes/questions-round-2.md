# Hand-over: owner questions, grilling round 1 (2026-12-03)

Branch `claude/questions-round-2`, a tracker PR with no product code. It follows
`notes/question-themes-290944.md`, which themed the open questions and cleared the ones already answered.

## What happened

The owner answered eleven questions in one round, one deferred. Several first recommendations came back for
more context (the owner asked for it on the festivity's End and on the fate chips), and the heading question
widened into whether the game is getting too dry. The rulings are recorded in the private RULINGS and
DECISIONS (2026-12-03 entries).

## Tracker changes

- **12 questions deleted** as answered: `step-label-liaise-phases`, `step-label-several-picks`,
  `log-line-breaks`, `log-unquoted-player-words-marks`, `ready-footer-wording`,
  `watcher-copy-own-move-heading`, `festivity-end-live-placement`, `make-introductions-fates-recap`,
  `make-demands-pre-roll`, `festivity-end-event-vs-war-join-lock-order`,
  `redelay-follow-up-failure-fails-the-finish`, `refusal-order-body-before-state`.
- **4 build items added**, independent of one another:
  - `log-player-words-quoted`: curly marks on the three fenced lines, log bodies keep line breaks.
  - `round-1-small-ui-rulings`: Liaise's "the parting", the Ready footer, used fate chips greyed.
  - `while-you-wait-and-festivity-end`: the own-move heading in three panels, End as the host's step.
  - `make-demands-pre-roll` (Sonnet): the book's narration step before a demand's roll.

## Where each deleted question is answered

| Question | Private file · section · bullet |
|---|---|
| step-label-liaise-phases | RULINGS · Clandestinely Liaise · "The step headings use the book's phase names, except the last" |
| step-label-several-picks | DECISIONS · Screen anatomy (screens outside a plan) · "A step heading names what is asked in plain words" |
| log-line-breaks, log-unquoted-player-words-marks | DECISIONS · Chat and the action log · "A player's words in a log line are quoted in curly marks" |
| ready-footer-wording | RULINGS · Dice rolls · "Ready locks a player's side…" (footer sentence) |
| watcher-copy-own-move-heading | DECISIONS · Several players acting · "The optional move's heading" |
| festivity-end-live-placement | DECISIONS · Several players acting · "Edges, ruled 2026-12-02" (amended 2026-12-03) |
| make-introductions-fates-recap | RULINGS · Make Introductions · "In the fates step, a fate already used is a greyed chip" |
| make-demands-pre-roll | RULINGS · Make Demands · "Make Demands gets the book's pre-roll narration step" |
| festivity-end-event-vs-war-join-lock-order | DECISIONS · Architecture · "Host Festivity's end-event and Make War's join can't deadlock" |
| redelay-follow-up-failure-fails-the-finish | RULINGS · Clandestinely Liaise · "If the follow-up meeting can't be created" (as built, #237) |
| refusal-order-body-before-state | DECISIONS · Errors · "A request that is both malformed and out of turn answers 400" (as built) |

## For the coordinator

- **The lock-order question was an engineering call, not the owner's.** The join and the end-event can't
  overlap (the table is never in the cost of battle and resolving a festivity at once). Whether end-event
  should still touch a player's assets in id order, as insurance, is yours to decide; no item was filed.
- **The game's voice** is a deferred design in the private DECISIONS: the owner worries the game is
  getting too dry. The book's flavour is in its sentences (each plan's and mar's opening line, the options,
  the Follow Scene prompts), not its step names. It is not a work item; a design board could take it up.

## Still open with the owner

- `watcher-grey-status-words`: deferred by the owner. Coloured words stay coloured in a copy for now.
- A Make War rules round: `war-many-sides-and-alliances`, `make-war-peace-proposal-loose-ends`.
