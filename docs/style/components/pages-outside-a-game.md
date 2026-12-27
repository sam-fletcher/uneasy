# Pages outside a game

The landing and sign-in pages, the app frame, Help and the feedback form. Each
rule here applies the [recipes](recipes.md) to a screen that has no game in it.

- **A form is a section, not a box.** The sign-in, reset and locked-out forms sit
  on the page with space between their parts. Only the controls in them are
  boxed (inputs, the chips and the buttons).
- **Log in and Sign up are two chips.** The one you're on wears the selected
  border, like any other choice.
- **Errors are a danger notice:** the danger mark beside the words, which is what
  `ErrorText` draws. A success that the user has just caused, such as a request
  sent or a password changed, is a success notice with `live` set.
- **A main button marks where we want the eye to go.** A screen may have more than
  one when more than one thing on it deserves the eye, each chosen for that reason
  (owner, 2026-12-04): Profile's Join and Send feedback; Help's Send feedback. So is
  Profile's "Turn both on" while this device is off (owner,
  2026-12-25, [Quieter reminders](../../decisions/quieter-reminders.md)), and
  "Install" when notifications are blocked and installing gets round the block (owner,
  2026-12-26, [Notification help](../../decisions/notification-help.md)). The
  sign-in and reset pages each have one. A play step still has its one main button,
  the move it commits: this rule is about screens with separate jobs, not a second
  commit in a step.
- **Help's topics are chips** (`Chip` with `compact`), and its figures take no box.
  Each figure's space and caption set it apart.
- **Diagrams are drawn at their real size.** An SVG's font size counts in the
  drawing's own units, so a diagram scaled down from a larger drawing can't use
  the text tokens. Help's Public Record figure is drawn at its real size for that reason.
- **The landing title is the one `--text-display` user.** Its small word is half
  that size, written as `calc(var(--text-display) * 0.5)`, which the guard accepts.
- **The two strips about the app stand on the raised grey.** The connection
  warning and the update banner both take `--color-surface` (see "Notices" in [Recipes](recipes.md)).
