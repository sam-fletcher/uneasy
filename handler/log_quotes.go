package handler

import (
	"regexp"
	"slices"
	"strings"
)

// The two invisible fences around a fenced span in a log body. The chat shows
// what lies between them exactly as typed, with or without curly marks inside,
// and parses names and assets everywhere else (frontend/src/lib/chat/logMarkup.ts:
// keep the two in step).
//
// A span is an open fence, text holding no fence, and a close fence. curlyQuote
// writes one around a player's own words, curly marks inside.
//
// They fence the text rather than the renderer skipping text between the curly
// marks because the curly marks are ambiguous: a player can type “ or ” (a phone
// keyboard turns a typed " into one), and one line can quote two things with a
// real mark between them. The fences are not: curlyQuote removes both characters
// from the player's text first, so nothing typed can end a span early or late.
// They are default-ignorable (U+2063 INVISIBLE SEPARATOR, U+2064 INVISIBLE
// PLUS), so a browser tab that predates them shows nothing extra.
const (
	quoteOpen  = "\u2063"
	quoteClose = "\u2064"
)

var quoteFenceStripper = strings.NewReplacer(quoteOpen, "", quoteClose, "", assetRefFence, "")

// curlyQuote wraps a player's own words in curly marks for the action log, and
// fences the result so the chat never parses the words for names or assets (see
// the fences above). The text goes in exactly as typed: a typed " stays a ", and
// a line break stays a line break; only the two invisible fence characters are
// dropped, and one newline at the very end is trimmed so no stray line falls
// before the closing mark. Quoting with %q would instead give straight marks,
// \" for a typed mark, and a literal \n (see the house style for "Inline text"
// in docs/style/inline-text.md).
//
// Use it only for a log body. Anything else a player reads (a secret's text, a
// panel) takes plainCurlyQuote, because nothing there knows the fences.
func curlyQuote(text string) string {
	return quoteOpen + plainCurlyQuote(trimEndNewline(stripFences(text))) + quoteClose
}

// trimEndNewline drops one newline (LF or CRLF) from the very end of text, and
// nothing else.
func trimEndNewline(text string) string {
	if strings.HasSuffix(text, "\r\n") {
		return text[:len(text)-2]
	}
	return strings.TrimSuffix(text, "\n")
}

// plainCurlyQuote is the curly marks around the text and nothing else, for text
// that does not go through the chat's log renderer.
func plainCurlyQuote(text string) string {
	return "“" + text + "”"
}

// wellFormedSpan is what curlyQuote writes: an opener, text holding neither fence
// (curly marks inside), and a closer. Posts written before the curly marks were
// added hold a span with no marks inside; it matches the same shape.
var wellFormedSpan = regexp.MustCompile(quoteOpen + "([^" + quoteOpen + quoteClose + "]*)" + quoteClose)

// stripFences removes the fence characters, and the one assetMark tags ids with, from text a
// player typed.
// assetMark and playerMark call it, since a name is typed text too.
func stripFences(text string) string {
	return quoteFenceStripper.Replace(text)
}

// normalizeLogBody is the backstop in EmitSystemPost, the one path every log
// body takes. It keeps each well-formed span curlyQuote wrote and
// drops every other fence character: a stray opener, an unbalanced closer, and
// a fence nested inside a span's text. So a fence that reached the body some
// other way (a typed name, an unquoted note) can never pair with a real one and
// swallow the text between. Outside the spans it also lifts out assetMark's tags and returns
// which asset each named one is (log_assets.go).
func normalizeLogBody(body string) (string, []assetRef) {
	var out strings.Builder
	var refs []assetRef
	unquoted := func(text string) {
		text, refs = liftAssetRefs(text, refs)
		out.WriteString(stripFences(text))
	}
	last := 0
	for _, m := range wellFormedSpan.FindAllStringIndex(body, -1) {
		unquoted(body[last:m[0]])
		out.WriteString(body[m[0]:m[1]])
		last = m[1]
	}
	unquoted(body[last:])
	// Entries for names with no asset (id 0) only hold their places; alone they say nothing.
	if !slices.ContainsFunc(refs, func(r assetRef) bool { return r.ID > 0 }) {
		refs = nil
	}
	return out.String(), refs
}
