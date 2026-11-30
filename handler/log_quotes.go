package handler

// curlyQuote wraps a player's own words in curly marks for the action log. The
// text goes in exactly as typed: a typed " stays a ", and a line break stays a
// line break. Quoting with %q would instead give straight marks, \" for a typed
// mark, and a literal \n (see the house style for "Inline text" in
// docs/STYLE_GUIDE.md).
func curlyQuote(text string) string {
	return "“" + text + "”"
}
