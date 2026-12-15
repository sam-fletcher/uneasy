---
title: "A connection that drops without a close frame is still logged as an error when the hub closes it"
order: 322
---

`closeConn` ([hub.go](../../../hub/hub.go)) says nothing when the connection had
already closed (`net.ErrClosed`, or the status of a close frame the peer sent). It
still logs at ERROR when the connection went without a close frame: `Conn.Close`
then fails reading the close handshake's reply with `io.EOF` (the peer closed the
TCP connection), or `ECONNRESET` when the request's context was cancelled first
(`TestCloseAfterAnAbruptDropIsStillAnError` shows the first).

That needs the connection to end without a close frame while `writePump` is still
running: a browser process killed, a proxy or the platform's edge cutting the
connection. It is not a phone that silently leaves the network: that one is found
by the ping timeout, and `writePump` discards `Close`'s error there (`_ =
c.conn.Close(StatusGoingAway, ...)`), so nothing is logged. So how common this is
is unknown.

It was left as an error because the item that asked for the change said to keep
the error for anything else. Look at production's ERROR lines first: if
`writePump: close connection` with `EOF` or `connection reset` is a large share
of them, match `io.EOF` and `syscall.ECONNRESET` in `alreadyClosed` (still on the
error, never its text) and flip that test. If they are rare, leave them: they are
then the unusual drops worth seeing.
