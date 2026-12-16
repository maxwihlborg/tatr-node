---
title: Bulk tag/untag (ie patch)
priority: 50
tags: scope, tui, rpc
closed: true
---

Currently when using the batch `:tag` and `:untag` commands from the tui the
interface freezes, should probably be sent as a bulk patch update to avoid rpc
lag.
