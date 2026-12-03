package handler

import (
	"regexp"
	"strings"
)

// The two invisible fences around a fenced span in a log body. The chat shows
// what lies between them exactly as typed, with or without curly marks inside,
// and parses names and assets everywhere else (frontend/src/lib/logMarkup.ts:
// keep the two in step).
//
// A span is an open fence, text holding no fence, and a close fence. curlyQuote
// puts the curly marks inside; fenceOnly leaves them out, for a player's free
// text that a line carries with no marks around it.
//
// They fence the text rather than the renderer skipping text between the curly
// marks because the curly marks are ambiguous: a player can type “ or ” (a phone
// keyboard turns a typed " into one), and one line can quote two things with a
// real mark between them. The fences are not: curlyQuote and fenceOnly remove
// both characters from the player's text first, so nothing typed can end a span
// early or late. They are default-ignorable (U+2063 INVISIBLE SEPARATOR, U+2064
// INVISIBLE PLUS), so a browser tab that predates them shows nothing extra.
const (
	quoteOpen  = "\u2063"
	quoteClose = "\u2064"
)

var quoteFenceStripper = strings.NewReplacer(quoteOpen, "", quoteClose, "")

// curlyQuote wraps a player's own words in curly marks for the action log, and
// fences the result so the chat never parses the words for names or assets (see
// the fences above). The text goes in exactly as typed: a typed " stays a ", and
// a line break stays a line break; only the two invisible fence characters are
// dropped. Quoting with %q would instead give straight marks, \" for a typed
// mark, and a literal \n (see the house style for "Inline text" in
// docs/STYLE_GUIDE.md).
//
// Use it only for a log body. Anything else a player reads (a secret's text, a
// panel) takes plainCurlyQuote, because nothing there knows the fences.
func curlyQuote(text string) string {
	return quoteOpen + plainCurlyQuote(stripFences(text)) + quoteClose
}

// fenceOnly fences a player's free text with no curly marks, so the chat shows
// it exactly as typed. Use it for a log line that carries a player's words
// without quote marks around them (the plan-prepared notes, say): the fence
// stops a typed **x** or @@1|name@@ from rendering as an asset or a name, and
// adds nothing visible. Like curlyQuote it drops both fence characters from the
// text first. Only the log renderer reads the fences, so use it only for a log
// body.
func fenceOnly(text string) string {
	return quoteOpen + stripFences(text) + quoteClose
}

// plainCurlyQuote is the curly marks around the text and nothing else, for text
// that does not go through the chat's log renderer.
func plainCurlyQuote(text string) string {
	return "“" + text + "”"
}

// wellFormedSpan is what curlyQuote and fenceOnly write: an opener, text holding
// neither fence (with or without curly marks inside), and a closer.
var wellFormedSpan = regexp.MustCompile(quoteOpen + "([^" + quoteOpen + quoteClose + "]*)" + quoteClose)

// stripFences removes both fence characters from text a player typed.
// assetMark and playerMark call it, since a name is typed text too.
func stripFences(text string) string {
	return quoteFenceStripper.Replace(text)
}

// normalizeLogBody is the backstop in EmitSystemPost, the one path every log
// body takes. It keeps each well-formed span curlyQuote or fenceOnly wrote and
// drops every other fence character: a stray opener, an unbalanced closer, and
// a fence nested inside a span's text. So a fence that reached the body some
// other way (a typed name, an unquoted note) can never pair with a real one and
// swallow the text between.
func normalizeLogBody(body string) string {
	var out strings.Builder
	last := 0
	for _, m := range wellFormedSpan.FindAllStringIndex(body, -1) {
		out.WriteString(stripFences(body[last:m[0]]))
		out.WriteString(body[m[0]:m[1]])
		last = m[1]
	}
	out.WriteString(stripFences(body[last:]))
	return out.String()
}
