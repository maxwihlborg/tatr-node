# tatr-node

## 2.1.0

### Minor Changes

- 3ffebc4: Changing many tasks at once from the tui — `:tag`, `:untag`, `:priority`,
  `:close`, `:open` and `d` on a selection — is one `UpdateMany` call rather than
  one per task, and the formatter runs once over all of them, so the tui no longer
  stalls while it works through the list. Contract 2.1: a tui this new needs a cli
  that speaks it.

  `tatr tag` and `tatr untag` write what their query matches the same way: the
  formatter runs once, and a task among them that does not parse stops the
  command before any file is written, where it used to rewrite the tasks before
  it.

## 2.0.1

No changes in this release.

## 2.0.0

### Major Changes

- 44b7a99: Views in the tui: each one picks its tasks by `filter` and `status` and groups
  them into `sections`, switched with `tab`, `shift+tab` and `1`–`9`. `tui.views`
  replaces `tui.segments`, which is no longer read. The rpc `Segment` is now
  `View` and takes the view's filter and status, so the contract is 2.0 and an
  older cli or tui is refused at the handshake. A view's `except` leaves out
  the tasks the views it names show.

### Patch Changes

- e747b7a: The MCP server tells agents to refer to another task as `[[<id>]]` with its full
  id, the form the language server follows to it: in its instructions, and on the
  `body` of `create_task` and `update_task`.
- e091e87: Internal: tasks are read and written through a `Repo` keyed by id, with the
  front matter codec and the source search split out, so no front end touches the
  file system directly. Output is unchanged; the mcp tools' `file` may now be
  null in their schema, for a repo that keeps tasks in no file, and is always a
  path for one on disk.

## 1.9.0

### Minor Changes

- `tatr rpc` gains what the tui needs to write tasks: `CreateFromText` creates a
  task from front matter and body written out in full, `Locate` answers with a
  task's file without reading it, so a broken one can still be opened, `Remove`
  deletes tasks all or none, and `Update` takes `closed`, which is how a task is
  reopened.

## 1.8.1

No changes in this release.

## 1.8.0

### Minor Changes

- e4ea5c8: Add `tatr rpc`, which serves the `@tatr-node/contract` rpc group over stdio for
  front ends such as `tatr-tui`: a handshake naming the contract version, the
  config, queries, segments, and creating, reading, updating, closing and
  watching tasks. Keys of `tatr.config.yaml` the cli does not know are now kept
  rather than dropped, so a front end can read a section of its own, and a task
  file that cannot be written now reports why instead of crashing.
