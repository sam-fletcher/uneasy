---
title: "A quoted log line's player words are parsed for names and assets"
order: 78
---

The chat renders a log body with `renderLogBody` (`frontend/src/lib/logMarkup.ts`). It expands the
marks `**asset**` and `@@id|name@@` everywhere in the body, including inside the curly marks around a
player's own words. So a player who types `**x**` in a quoted rumor, law or marginalia sees an italic
asset name inside the quote. `logMarkup.ts` says bodies quote player words verbatim, so only the
doubled delimiters are safe; nothing skips a quoted span.

The style guide's Inline text rule says a quote is never parsed for names or assets (`Quote`). This
was already true before #166; the curly marks made it more visible, not new.

**Fix options, for the owner to choose:** have `renderLogBody` leave the text between a log line's
curly marks alone, or have the server wrap quoted player words in a mark the renderer skips. Either way,
the style guide's rule decides what the quote looks like.

**Done when:** a log quote containing `**x**` or `@@1|name@@` renders as typed, with no name styling, and
`shared/inlineText.test.ts` covers it.
