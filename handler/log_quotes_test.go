package handler

// Pure (no-DB) tests for curlyQuote, the helper the action log quotes a player's
// own words with. It must never escape anything inside the marks, and it fences
// the quote so the chat shows it unparsed.

import "testing"

func TestCurlyQuote_WrapsPlainText(t *testing.T) {
	if got, want := curlyQuote("the crown is ours"), quoteOpen+"“the crown is ours”"+quoteClose; got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_KeepsATypedStraightQuoteAsTyped(t *testing.T) {
	got := curlyQuote(`he said "no"`)
	want := quoteOpen + "“he said \"no\"”" + quoteClose
	if got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_KeepsALineBreakAsALineBreak(t *testing.T) {
	got := curlyQuote("first line\n\nsecond line")
	want := quoteOpen + "“first line\n\nsecond line”" + quoteClose
	if got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_KeepsTypedCurlyMarksAndMarkup(t *testing.T) {
	// Nothing typed is escaped or altered: curly marks, **asset** and @@id|name@@
	// marks all stay, because the fences, not the text, say where the quote ends.
	text := "he said “no” and **x** to @@1|bob@@"
	if got, want := curlyQuote(text), quoteOpen+"“"+text+"”"+quoteClose; got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_DropsTypedFenceCharacters(t *testing.T) {
	// The fences are what make the end of a quote unambiguous, so a typed copy of
	// either one (invisible, so a player won't notice) must not survive.
	got := curlyQuote("a" + quoteClose + "**x**" + quoteOpen + "b")
	want := quoteOpen + "“a**x**b”" + quoteClose
	if got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestPlainCurlyQuote_HasNoFences(t *testing.T) {
	if got, want := plainCurlyQuote("the crown is ours"), "“the crown is ours”"; got != want {
		t.Errorf("plainCurlyQuote = %q, want %q", got, want)
	}
}
