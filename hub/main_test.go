package hub

import (
	"bytes"
	"os"
	"runtime/pprof"
	"testing"
)

// TestMain fails the run if any goroutine leaked. Two checks cover two cases:
//
//   - Inside a synctest bubble, synctest.Test itself fails a test that leaves a
//     goroutine blocked (the bubble cannot end), so a hub or client a test forgot
//     to stop is reported against that test, by name.
//   - The runtime's goroutine leak profile covers whatever runs outside a bubble:
//     goroutines blocked for good on a channel or lock nothing else can reach.
//     (It cannot see a goroutine parked on a reachable hub channel, which is why
//     the bubble is the main check.)
func TestMain(m *testing.M) {
	code := m.Run()
	if code == 0 {
		// Count reads 0 until a write has run the leak-detecting GC, so write first.
		var report bytes.Buffer
		if p := pprof.Lookup("goroutineleak"); p != nil && p.WriteTo(&report, 1) == nil && p.Count() > 0 {
			os.Stderr.Write(report.Bytes())
			code = 1
		}
	}
	os.Exit(code)
}
