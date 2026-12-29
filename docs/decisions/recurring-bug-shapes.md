# Recurring bug shapes

These mistakes keep coming back: they predicted most of the audit's findings, so check for them first. One file per area. Read each one your change, review or bug touches; a change to both the server and the page needs the first two at least.

- Changing or reviewing Go: a route, a query, a transaction, a plan's gates, rankings or the log → [Server and rules](recurring-bug-shapes-server.md)
- Changing what the page does with a read, a WebSocket message, a reconnect, a refused move or two taps → [Which answer is newer](recurring-bug-shapes-order.md)
- Changing a Svelte component, its scrolling, its CSS or its copy → [Drawing the page](recurring-bug-shapes-page.md)
- Writing or reviewing a test, a fixture, a seed or an e2e spec → [Tests](recurring-bug-shapes-tests.md)

**Adding one:** put it in the file for its area, as one bullet: the shape in bold, then where it bit, and the helper or test that holds it.
