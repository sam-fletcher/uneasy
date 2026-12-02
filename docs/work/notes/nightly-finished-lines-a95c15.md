# Nightly e2e: finished-lines wide-screen tests (issue #131)

## What changed and why

Three tests in `finished_lines.spec.ts` (the 1400px ones) failed in the first
nightly to run them on Linux: bob's note kept its button at 1400px.

**Cause: an app bug the spec's note was too close to.** A finished line with no
`detail` shows its chevron only because it is cut, and the chevron (20px + 8px gap)
takes 28px from the text. `FinishedStep` measured "cut" as `scrollWidth >
clientWidth` of the text box *with the chevron in the row*. A line wider than
that shrunk box (372px) but narrower than the plain one (400px) was therefore
stable in both states: plain when it first renders at that width, a button when
it arrives from a narrower window (a button because it is cut, cut because it is
a button). The spec resizes 375 -> 1400, which is the arriving-from-narrower path.

Linux's Chromium sets the same words wider (374px against macOS's 360px, same
Spectral woff2, loaded in both; no fallback font, the quote glyphs are plain
U+201C/U+201D), which put the note inside the 372..400 band. On macOS it was 360,
under 372, so it never reached it. "Linux fonts are wider" was true but only the
trigger.

- `lineFit.ts`: `isCut(el, spare = 0)` counts the room the chevron is taking.
- `FinishedStep.svelte`: passes the chevron's width + gap when the line has no
  detail (a detail line always has its chevron and gets no credit).
- `lineFit.test.ts`: the 374px-in-372px case.
- `finished_lines.spec.ts`: the note is no longer a fixed string. It is measured
  (`noteInTheBand`) in a throwaway game to land in the middle of (cut room, plain
  room], so the spec exercises the band on any platform's metrics.

## How it was verified

All against this worktree's own server (:8196) and private database.
- Reproduced in `mcr.microsoft.com/playwright:v1.60.0-noble` (the version in
  `package.json`): the same 3 tests fail with Expected 0 / Received 1.
- Probe at 1400px, Linux: text 374px, box 372px, column 424px. macOS: text 360px,
  box 400px (plain, no chevron).
- Fixed app: 5 of 5 in the Linux image and on macOS, five runs each, all green.
- Bite: the app fix reverted, the new spec fails the same 3 tests on macOS **and**
  Linux. The old spec (fixed string) passed on macOS against the same bug.
- `make check-fast` green. Not run: `make test-integration` (no Go changed), the
  rest of the Playwright suite.

## Behaviour changes to look at before merging

A line 372..400px wide in a 424px column (rare: a phone rotated to landscape, a
resized window) that used to stay a button after growing is now plain text, as the
owner's rule says ("a line that fits presses nothing"). The first render at a
width is unchanged.

## Open questions for the owner

None.

## Noticed, not fixed

Issue #131 stays open until a nightly is green.
