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

// A fence typed into a name must not reach the body: it could pair with a real quote
// quote's closer and swallow everything between.
func TestAssetMarkAndPlayerMark_DropTypedFences(t *testing.T) {
	if got, want := normalizedBody(assetMark(3, "a"+quoteOpen+"b")), "**ab**"; got != want {
		t.Errorf("assetMark = %q, want %q", got, want)
	}
	if got, want := playerMark(7, "a"+quoteClose+"b"), "@@7|ab@@"; got != want {
		t.Errorf("playerMark = %q, want %q", got, want)
	}
}

func TestNormalizeLogBody_KeepsRealQuotesAndDropsEveryOtherFence(t *testing.T) {
	realQuote := curlyQuote("he said “no” and **x**")
	// An unquoted note and a name that carried fences in, around a real quote.
	body := "alice prepared Spread Rumors: stray" + quoteOpen + " note, then " + realQuote + " and a" + quoteClose + "b"
	want := "alice prepared Spread Rumors: stray note, then " + realQuote + " and ab"
	if got := normalizedBody(body); got != want {
		t.Errorf("normalizeLogBody = %q, want %q", got, want)
	}
	if got := normalizedBody(realQuote); got != realQuote {
		t.Errorf("a real quote changed: %q", got)
	}
	if got := normalizedBody("no quotes here"); got != "no quotes here" {
		t.Errorf("plain body changed: %q", got)
	}
}

func TestCurlyQuote_TrimsOneNewlineAtTheEnd(t *testing.T) {
	// A typed newline at the very end would put a stray line before the closing
	// mark. Only one is trimmed; a break inside the words is kept.
	if got, want := curlyQuote("the crown is ours\n"), quoteOpen+"“the crown is ours”"+quoteClose; got != want {
		t.Errorf("curlyQuote = %q, want %q", got, want)
	}
	if got, want := curlyQuote("the crown is ours\r\n"), quoteOpen+"“the crown is ours”"+quoteClose; got != want {
		t.Errorf("curlyQuote (CRLF) = %q, want %q", got, want)
	}
	if got, want := curlyQuote("first\n\n"), quoteOpen+"“first\n”"+quoteClose; got != want {
		t.Errorf("curlyQuote (two newlines) = %q, want %q", got, want)
	}
	if got, want := curlyQuote("\nfirst"), quoteOpen+"“\nfirst”"+quoteClose; got != want {
		t.Errorf("curlyQuote (leading newline) = %q, want %q", got, want)
	}
}

func TestNormalizeLogBody_KeepsAMarksLessSpan(t *testing.T) {
	// A span written before the marks were added (fenceOnly, now gone): old
	// posts keep their fences, and the backstop keeps them too.
	span := quoteOpen + "**x** and @@1|y@@" + quoteClose
	body := "bob prepared Seek Answers: " + span
	if got := normalizedBody(body); got != body {
		t.Errorf("normalizeLogBody = %q, want %q", got, body)
	}
}

func TestNormalizeLogBody_StripsStrayAndUnbalancedFences(t *testing.T) {
	// A lone opener, a lone closer, and a closer that follows a span: none of
	// them is a well-formed span, so each is dropped and the text is kept.
	cases := []struct{ in, want string }{
		{"a" + quoteOpen + "b", "ab"},
		{"a" + quoteClose + "b", "ab"},
		{"a" + quoteOpen + "b" + quoteOpen + "c", "abc"},
		{"a" + quoteClose + quoteOpen + "b" + quoteClose, "a" + quoteOpen + "b" + quoteClose},
	}
	for _, c := range cases {
		if got := normalizedBody(c.in); got != c.want {
			t.Errorf("normalizedBody(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestNormalizeLogBody_NestedFenceInsideASpanStrippedButInnerSpanKept(t *testing.T) {
	// A fence inside a span's text ends it, so the outer opener is a stray and
	// the inner pair is the one well-formed span. The inner span is kept (as the
	// existing stray-opener test requires); the outer fences are dropped.
	body := quoteOpen + "a" + quoteOpen + "b" + quoteClose + "c" + quoteClose
	want := "a" + quoteOpen + "b" + quoteClose + "c"
	if got := normalizedBody(body); got != want {
		t.Errorf("normalizeLogBody = %q, want %q", got, want)
	}
}

// Per-line tests: a line that carries a player's own words quotes them in curly
// marks, fenced, so a typed **x** and @@1|y@@ show as typed and the backstop keeps
// the span.
func TestPreparedLogBody_QuotesTheNotesAsTyped(t *testing.T) {
	body := preparedLogBody("alice", "Seek Answers", "ask **x** of @@1|y@@")
	want := "alice prepared Seek Answers: " + quoteOpen + "“ask **x** of @@1|y@@”" + quoteClose
	if body != want {
		t.Errorf("preparedLogBody = %q, want %q", body, want)
	}
	if got := normalizedBody(body); got != body {
		t.Errorf("backstop changed the prepared line: %q", got)
	}
}

func TestPreparedLogBody_KeepsTheNotesLineBreaks(t *testing.T) {
	body := preparedLogBody("alice", "Seek Answers", "first line\nsecond line")
	want := "alice prepared Seek Answers: " + quoteOpen + "“first line\nsecond line”" + quoteClose
	if body != want {
		t.Errorf("preparedLogBody = %q, want %q", body, want)
	}
}

func TestPreparedLogBody_EmptyNotesAddNoMarksOrVisibleText(t *testing.T) {
	if got, want := preparedLogBody(
		"alice",
		"Seek Answers",
		"",
	), "alice prepared Seek Answers: "; got != want {
		t.Errorf("preparedLogBody = %q, want %q", got, want)
	}
}

func TestMWPeaceProposedBody_QuotesTheTermsAsTyped(t *testing.T) {
	body := mwPeaceProposedBody("@@2|bob@@", "hand over **Old Keep** to @@1|y@@")
	want := "@@2|bob@@ proposed peace terms: " + quoteOpen + "“hand over **Old Keep** to @@1|y@@”" + quoteClose
	if body != want {
		t.Errorf("mwPeaceProposedBody = %q, want %q", body, want)
	}
	if got := normalizedBody(body); got != body {
		t.Errorf("backstop changed the peace line: %q", got)
	}
}

func TestChronicleLogBody_QuotesTheNarrationAsTyped(t *testing.T) {
	body := chronicleLogBody("Chronicle Histories succeeded.", "  dug up **Old Keep** and @@1|y@@  ")
	want := "Chronicle Histories succeeded. The chronicler's notes say: " + quoteOpen + "“dug up **Old Keep** and @@1|y@@”" + quoteClose
	if body != want {
		t.Errorf("chronicleLogBody = %q, want %q", body, want)
	}
	if got := normalizedBody(body); got != body {
		t.Errorf("backstop changed the chronicle line: %q", got)
	}
}

func TestChronicleLogBody_BlankNarrationAddsNothing(t *testing.T) {
	if got := chronicleLogBody("Chronicle Histories succeeded.", "   "); got != "Chronicle Histories succeeded." {
		t.Errorf("chronicleLogBody = %q, want the log body unchanged", got)
	}
}

// bareMark is a name's mark as a stored body has it.
func bareMark(name string) string { return "**" + name + "**" }

// normalizedBody is normalizeLogBody's text, for the tests that are about fences.
func normalizedBody(body string) string {
	out, _ := normalizeLogBody(body)
	return out
}
