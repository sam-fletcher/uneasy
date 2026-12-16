package main

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	appMiddleware "uneasy/middleware"
)

// UNEASY_DB_TRIP_DELAY slows every statement down so a race that needs time can show on a laptop.
// Production has no query counter and no way to slow its own database: outside dev the tracer is
// nil whatever the variable says, so the delay can never be switched on there.
func TestDBTripDelayIsDevOnly(t *testing.T) {
	require.Nil(t, dbQueryTracer(false, "25ms"), "production must never trace, or delay, its statements")
	require.Nil(t, dbQueryTracer(false, ""))
	require.Nil(t, dbQueryTracer(false, "garbage"))

	tracer, ok := dbQueryTracer(true, "25ms").(appMiddleware.QueryTracer)
	require.True(t, ok)
	require.Equal(t, 25*time.Millisecond, tracer.Delay)

	for _, bad := range []string{"", "soon", "-5ms", "25"} {
		tracer, ok := dbQueryTracer(true, bad).(appMiddleware.QueryTracer)
		require.True(t, ok, bad)
		require.Zero(t, tracer.Delay, "%q must mean no delay", bad)
	}
}
