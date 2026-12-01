package handler

import "strings"

// The two invisible fences around a quoted span in a log body. The chat shows
// what lies between them exactly as typed, and parses names and assets
// everywhere else (frontend/src/lib/logMarkup.ts: keep the two in step).
//
// They fence the quote rather than the renderer skipping text between the curly
// marks because the curly marks are ambiguous: a player can type “ or ” (a phone
// keyboard turns a typed " into one), and one line can quote two things with a
// real mark between them. The fences are not: curlyQuote removes both characters
// from the player's text first, so nothing typed can end a span early or late.
// They are default-ignorable (U+2063 INVISIBLE SEPARATOR, U+2064 INVISIBLE
// PLUS), so a browser tab that predates them shows nothing extra.
const (
	quoteOpen  = "⁣"
	quoteClose = "⁤"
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
	return quoteOpen + plainCurlyQuote(quoteFenceStripper.Replace(text)) + quoteClose
}

// plainCurlyQuote is the curly marks around the text and nothing else, for text
// that does not go through the chat's log renderer.
func plainCurlyQuote(text string) string {
	return "“" + text + "”"
}
