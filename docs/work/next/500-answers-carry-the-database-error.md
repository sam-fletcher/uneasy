---
title: "Stop 500 answers carrying the database's error text"
order: 319
---

`respondInternalErr` and `respondHTTPErr`
([respond.go](../../../handler/respond.go)) put the underlying error in the
response body ("could not list tables: <err>"). The client shows that string
to the player, and a connection error from the driver names the database, its
user and its host. The error is already logged, so the body can be the plain
message. `read_failed.go` does that for the reads it answers (`readFailedMsg`).
