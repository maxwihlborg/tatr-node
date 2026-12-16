---
"tatr-node": minor
"@tatr-node/tui": patch
"@tatr-node/contract": minor
---

Changing many tasks at once from the tui — `:tag`, `:untag`, `:priority`,
`:close`, `:open` and `d` on a selection — is one `UpdateMany` call rather than
one per task, and the formatter runs once over all of them, so the tui no longer
stalls while it works through the list. Contract 2.1: a tui this new needs a cli
that speaks it.

`tatr tag` and `tatr untag` write what their query matches the same way: the
formatter runs once, and a task among them that does not parse stops the
command before any file is written, where it used to rewrite the tasks before
it.
