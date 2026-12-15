---
title: "`make bite` can crash while stopping a test that started a server"
order: 320
---

`scripts/bite.py`'s `stop` signals the test command's whole process group after
it ends. On macOS, `os.killpg` raised `PermissionError` there, not the
`ProcessLookupError` it catches, when `TEST` was a script that started the app's
server in the background and killed it in an `EXIT` trap without waiting for it.
The traceback comes after the baseline run, so the broken run never happens
(the file is left as it was).

Making the trap `wait` for the server avoided it. The likely cause is a group
holding only a process that has exited and not been reaped, which I did not
confirm. Catch `PermissionError` in `stop`, with a case in
`scripts/test_bite.py`.
