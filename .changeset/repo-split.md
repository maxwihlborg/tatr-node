---
"tatr-node": patch
---

Internal: tasks are read and written through a `Repo` keyed by id, with the
front matter codec and the source search split out, so no front end touches the
file system directly. Output is unchanged; the mcp tools' `file` may now be
null in their schema, for a repo that keeps tasks in no file, and is always a
path for one on disk.
