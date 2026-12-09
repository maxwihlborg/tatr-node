---
"tatr-node": major
"@tatr-node/tui": major
---

Views in the tui: each one picks its tasks by `filter` and `status` and groups
them into `sections`, switched with `tab`, `shift+tab` and `1`–`9`. `tui.views`
replaces `tui.segments`, which is no longer read. The rpc `Segment` is now
`View` and takes the view's filter and status, so the contract is 2.0 and an
older cli or tui is refused at the handshake. A view's `except` leaves out
the tasks the views it names show.
