# The loading title

A small "Uneasy Lies the Head", in the home page's three lines, centred on a
blank screen while the app opens and while a page's first data loads. The owner
(2026-12-30): "loading the profile page, a table for the first time, and
reloading after new builds can all take over a second, and almost the whole
screen is blank during them. I don't want anything over-bearing". Loading
within an open table is left alone: the owner calls loading the play area
"usually too fast and frequent to make a title a good idea". Of the mock-ups: "I like the idea of C" (fade in, pulse only on a long
wait), "but can we do it with the text layout of the home page?"

The size is the owner's too (2026-12-30): shown 22px and 30px side by side,
they picked "Medium", which is 30px. The timings and everything else below are
how it is built, not owner rulings.

## Where it lives

One element in [app.html](../../frontend/src/app.html), with its CSS. It is
drawn from the HTML alone, before the app's script, stylesheets or fonts, so
the letters are SVG shapes (outlines of the display font) and the colours are
copies of three tokens (`loadingTitle.test.ts` holds them equal). CSS alone shows
and hides it. No script touches it, so it is the same element from the first
paint to the first page and can't jump or restart.

| | |
|---|---|
| size | 30px: `font-size` on `#loading-title`, the one place to change it. In `rem`, so larger for a reader who asks for larger text |
| fade | starts at once, 0.9s, `ease-in` |
| pulse | from 1.5s, between full and 45%, 2.4s a cycle |
| reduced motion | the fade only, `linear` ([Motion](motion.md)) |

The fade eases in, against [Motion](../decisions/screen-anatomy/motion.md)'s
"Arriving eases out". That is the coordinator's exception for this title, not an
owner ruling: the slow start stands in for the 0.3s wait the owner questioned,
so a quick load barely shows it.

## When it shows

It is up until the app has drawn. After that it is up only while the page holds
an element with `data-page-loading`, and never beside the connection notice or
the update banner. A browser that cannot read `:has()` never shows it, or the
long-wait line: every rule that takes them away needs it.

An invite link shows the title, then the join page's "Taking your seat…", then
the title again for the table. Accepted (the coordinator): those words are a
screen of their own that says what the title can't.

A table in two columns has a line between them that crosses the title at some
widths, so the table page makes it clear for as long as the title is up.

**A page with a first load of its own** puts `data-page-loading` on the
"Loading…" it already draws, and leaves it off when there is an error beside it
(Profile's Retry). While the title stands for those words they are there for a
screen reader and not seen. Once a page has drawn, nothing that loads inside it
takes the attribute (a panel in the play area, a reconnect, a resync), since it
keeps what is on screen. A page painted from its saved copy
(`lib/sync/pageCache`) draws no "Loading…", so shows no title.

**A page that redirects after its check** stays loading until it has left:
`await leaveWithin(goto(…))` (`lib/boot/leaveWithin`), so that the flag clears
only afterwards. The wait ends after ten seconds, because a destination whose
code hangs would otherwise leave the title up with nothing to tap; the page then
draws what it has. Profile counts that as a failed load, so its Retry keeps
"Loading…".

**The home page** holds itself behind the title when this device was last
signed in (`lib/boot/signedInMark`), since the installed app opens there and is
sent on to Profile. It draws once the check finds nobody, fails, or has taken
ten seconds. Without the mark it draws at once.

**A page's code that never arrives** would leave a title pulsing for good. After
about 16 seconds with nothing drawn, "This is taking a long time." and a Reload
link show and the pulse stops.

## The stylesheets

A stylesheet in `<head>` holds back the first paint, title and all. So the
built page loads each as a print stylesheet and switches it on when it arrives
(`lib/boot/appStyles`, from `hooks.server.ts`), and the root layout's `load`
waits for them, so no screen is drawn unstyled. A stylesheet that never arrives
leaves the app waiting behind the title, and the long-wait line takes over. Keep
new render-blocking `<link>` or `<script src>` tags out of `app.html`.

**iOS Safari** has a rule of its own: with under 200 characters of text on the
page it paints nothing while a stylesheet or font above its lowest priority is
still loading, and the title's shapes don't count. A print stylesheet is at the
lowest, so give these no `fetchpriority`, and put no preload in `app.html`.
Chromium shows none of this: check a change here on the iOS Simulator, with the
app's scripts and stylesheets held back.
