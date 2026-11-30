package handler

// Pure (no-DB) tests for curlyQuote, the helper the action log quotes a player's
// own words with. It must never escape anything inside the marks.

import "testing"

func TestCurlyQuote_WrapsPlainText(t *testing.T) {
	if got, want := curlyQuote("the crown is ours"), "“the crown is ours”"; got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_KeepsATypedStraightQuoteAsTyped(t *testing.T) {
	got := curlyQuote(`he said "no"`)
	want := "“he said \"no\"”"
	if got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}

func TestCurlyQuote_KeepsALineBreakAsALineBreak(t *testing.T) {
	got := curlyQuote("first line\n\nsecond line")
	want := "“first line\n\nsecond line”"
	if got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
}
