package model

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// The WebSocket event names are written twice: as Event* constants in ws.go, which
// the server sends, and as string literals in the client, the EventTypes object in
// frontend/src/lib/sync/ws.ts and the key map of the Prologue's channel in
// frontend/src/lib/prologue/channel.ts. Nothing compares the two, and a rename on
// one side silently drops the event on the other. This test reads the two client
// files as text and fails when a client name matches no server constant.

// serverDeclaredElsewhere lists client event names that the server sends, but whose
// constant is declared outside model/ws.go. Each value is the Go file that holds the
// literal; the test checks that the literal is still there and that the entry is
// still needed.
//
// The demand.* events are the Make Demands plan's, declared as the demandEvent*
// constants in handler/plan_make_demands.go and handler/demands_held.go. Moving them into ws.go would be an edit
// to handler/; do that as a follow-up and then delete these entries.
var serverDeclaredElsewhere = map[string]string{
	"demand.prepared":        "handler/demands_held.go",
	"demand.resolved":        "handler/plan_make_demands.go",
	"demand.draft_pick":      "handler/plan_make_demands.go",
	"demand.counter_pending": "handler/plan_make_demands.go",
	"demand.counter_placed":  "handler/demands_held.go",
	"demand.leverage_set":    "handler/plan_make_demands.go",
	"demand.retargeted":      "handler/plan_make_demands.go",
}

var (
	// The EventTypes object runs from its declaration to the closing `} as const;`.
	// Each entry is one `Name: 'event.name',` line; comments never start with that shape.
	eventTypesBlock = regexp.MustCompile(`(?s)export const EventTypes = \{(.*?)\n\} as const;`)
	eventTypesEntry = regexp.MustCompile(`(?m)^\s*\w+: '([^']+)',`)

	// The Prologue channel's event map is the PrologueEvents interface; its keys are
	// the quoted names at the start of a line. Nested payload fields are unquoted.
	channelEventsBlock = regexp.MustCompile(`(?s)export interface PrologueEvents \{(.*?)\n\}`)
	channelEventKey    = regexp.MustCompile(`(?m)^\s*'([^']+)'\s*:`)
)

// serverEventNames maps each event name in ws.go to its constant's name: every
// Event* constant with a string literal value. Cmd* constants are commands the
// client sends, so they are not events and are left out.
func serverEventNames(t *testing.T) map[string]string {
	t.Helper()
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "ws.go", nil, 0)
	if err != nil {
		t.Fatalf("parse ws.go: %v", err)
	}
	names := map[string]string{}
	for _, decl := range file.Decls {
		gen, ok := decl.(*ast.GenDecl)
		if !ok || gen.Tok != token.CONST {
			continue
		}
		for _, spec := range gen.Specs {
			vs := spec.(*ast.ValueSpec)
			for i, id := range vs.Names {
				if !strings.HasPrefix(id.Name, "Event") || i >= len(vs.Values) {
					continue
				}
				lit, ok := vs.Values[i].(*ast.BasicLit)
				if !ok || lit.Kind != token.STRING {
					continue
				}
				value, err := strconv.Unquote(lit.Value)
				if err != nil {
					t.Fatalf("unquote %s: %v", id.Name, err)
				}
				names[value] = id.Name
			}
		}
	}
	if len(names) == 0 {
		t.Fatal("found no Event* string constants in ws.go; the parse has gone wrong")
	}
	return names
}

// clientEventNames returns every event name the two client files declare, as a set.
func clientEventNames(t *testing.T) map[string]bool {
	t.Helper()
	names := map[string]bool{}

	wsText := readRepoFile(t, "frontend/src/lib/sync/ws.ts")
	block := eventTypesBlock.FindStringSubmatch(wsText)
	if block == nil {
		t.Fatal("frontend/src/lib/sync/ws.ts: no EventTypes object found; the test's pattern needs updating")
	}
	wsNames := eventTypesEntry.FindAllStringSubmatch(block[1], -1)
	if len(wsNames) == 0 {
		t.Fatal("frontend/src/lib/sync/ws.ts: EventTypes has no entries; the test's pattern needs updating")
	}
	// Every line that is not blank or a comment must have been read as an entry; a line
	// the pattern missed would otherwise leave its event unchecked and the test green.
	if lines := eventTypesLines(block[1]); lines != len(wsNames) {
		t.Fatalf("frontend/src/lib/sync/ws.ts: EventTypes has %d entry lines but the test read %d; "+
			"an entry in a form the pattern does not match is going unchecked", lines, len(wsNames))
	}
	for _, m := range wsNames {
		names[m[1]] = true
	}

	channelText := readRepoFile(t, "frontend/src/lib/prologue/channel.ts")
	block = channelEventsBlock.FindStringSubmatch(channelText)
	if block == nil {
		t.Fatal(
			"frontend/src/lib/prologue/channel.ts: no PrologueEvents interface found; the test's pattern needs updating",
		)
	}
	channelNames := channelEventKey.FindAllStringSubmatch(block[1], -1)
	if len(channelNames) == 0 {
		t.Fatal("frontend/src/lib/prologue/channel.ts: PrologueEvents has no keys; the test's pattern needs updating")
	}
	if lines := channelKeyLines(block[1]); lines != len(channelNames) {
		t.Fatalf("frontend/src/lib/prologue/channel.ts: PrologueEvents has %d key lines but the test read %d; "+
			"a key in a form the pattern does not match is going unchecked", lines, len(channelNames))
	}
	for _, m := range channelNames {
		names[m[1]] = true
	}
	return names
}

// eventTypesLines counts the lines of the EventTypes body that are neither blank nor
// comments. Each must be one entry.
func eventTypesLines(body string) int {
	n := 0
	for line := range strings.SplitSeq(body, "\n") {
		s := strings.TrimSpace(line)
		if s == "" || strings.HasPrefix(s, "//") {
			continue
		}
		n++
	}
	return n
}

// channelKeyLines counts the top-level members of the PrologueEvents body: the lines
// indented by exactly one tab that are neither comments nor a closing brace. Nested
// payload fields are indented deeper and are not keys.
func channelKeyLines(body string) int {
	n := 0
	for line := range strings.SplitSeq(body, "\n") {
		if !strings.HasPrefix(line, "\t") || strings.HasPrefix(line, "\t\t") {
			continue
		}
		s := line[1:]
		if s == "" || strings.ContainsRune("/*} ", rune(s[0])) {
			continue
		}
		n++
	}
	return n
}

func readRepoFile(t *testing.T, rel string) string {
	t.Helper()
	// Go runs a package's tests in its directory, so the repo root is one level up.
	data, err := os.ReadFile(filepath.Join("..", rel))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	return string(data)
}

// TestClientEventNamesExistOnServer fails when the client names an event the server
// does not declare, which is the silent drop the header describes. It also fails on
// a stale serverDeclaredElsewhere entry, so the list cannot outlive its reason.
// It logs (without failing) the server events no client file names; run with -v to
// see them.
func TestClientEventNamesExistOnServer(t *testing.T) {
	server := serverEventNames(t)
	client := clientEventNames(t)

	for name := range client {
		if _, ok := server[name]; ok {
			continue
		}
		file, elsewhere := serverDeclaredElsewhere[name]
		if !elsewhere {
			t.Errorf("client event %q has no Event* constant in model/ws.go; a rename on one side drops it", name)
			continue
		}
		if !strings.Contains(readRepoFile(t, file), `"`+name+`"`) {
			t.Errorf("client event %q: its literal is no longer in %s", name, file)
		}
	}

	for name := range serverDeclaredElsewhere {
		if _, ok := server[name]; ok {
			t.Errorf("serverDeclaredElsewhere lists %q, but model/ws.go now declares it; delete the entry", name)
		} else if !client[name] {
			t.Errorf("serverDeclaredElsewhere lists %q, but no client file names it; delete the entry", name)
		}
	}

	var unnamed []string
	for value := range server {
		if !client[value] {
			unnamed = append(unnamed, value)
		}
	}
	sort.Strings(unnamed)
	t.Logf("%d server events no client file names (expected; the client may not handle them): %s",
		len(unnamed), strings.Join(unnamed, ", "))
}
