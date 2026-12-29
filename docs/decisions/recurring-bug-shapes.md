# Recurring bug shapes

These mistakes keep coming back: they predicted most of the audit's findings, so check for them first. One file per area. **Read every file with a line that fits your change;** most changes fit two or more.

- [Server and rules](recurring-bug-shapes-server.md)
  - a route, a query, a transaction, a migration, a plan's gates, rankings, the log, or any other Go
  - a form that sends typed words: what a second tap, or a lost answer, does to them
- [Which answer is newer](recurring-bug-shapes-order.md)
  - what the page does with a read, a WebSocket message, a reconnect, a refused move or two taps
  - a component with an effect that resets something, or a `{#key}` added, narrowed or removed
  - Go that sends a WebSocket message or a chat line (`SendEvent`, `SendChat`), or a move that sends several
- [Drawing the page](recurring-bug-shapes-page.md)
  - a Svelte component, its scrolling, its CSS or the state it holds
  - a `lib/` helper that scrolls, runs an effect, picks a colour or holds a draft
  - words a player reads, wherever they are written: Go's log lines and errors too
- [Tests](recurring-bug-shapes-tests.md)
  - a test, a fixture, a seed, an e2e spec or an `/api/dev` shortcut

**Adding one:** put it in the file for its area, as one bullet: the shape in bold, then where it bit, and the helper or test that holds it.
