# @tatr-node/tui

## 2.1.0

### Minor Changes

- b68d274: `draft` in the `tui` section of `tatr.config.yaml` sets what the draft `c` opens
  starts with: its `title`, `tags` and `priority`, and any other front matter key.
- eb2fdb8: `--tatr-bin`, or `TATR_BIN`, names the cli the tui starts `rpc` from, in place
  of the `tatr` on `$PATH`.

### Patch Changes

- 3ffebc4: Changing many tasks at once from the tui — `:tag`, `:untag`, `:priority`,
  `:close`, `:open` and `d` on a selection — is one `UpdateMany` call rather than
  one per task, and the formatter runs once over all of them, so the tui no longer
  stalls while it works through the list. Contract 2.1: a tui this new needs a cli
  that speaks it.

  `tatr tag` and `tatr untag` write what their query matches the same way: the
  formatter runs once, and a task among them that does not parse stops the
  command before any file is written, where it used to rewrite the tasks before
  it.

- 4824d02: - H/L now also switch tabs
  - {/} now also switch section

## 2.0.1

### Patch Changes

- cc20378: Shift+J and shift+K scroll the preview again, and code in it is coloured again.

## 2.0.0

### Major Changes

- 44b7a99: Views in the tui: each one picks its tasks by `filter` and `status` and groups
  them into `sections`, switched with `tab`, `shift+tab` and `1`–`9`. `tui.views`
  replaces `tui.segments`, which is no longer read. The rpc `Segment` is now
  `View` and takes the view's filter and status, so the contract is 2.0 and an
  older cli or tui is refused at the handshake. A view's `except` leaves out
  the tasks the views it names show.

### Minor Changes

- 04d43a7: `d` takes its targets out of the view by the view's `status`: it closes them in
  a view of open tasks, reopens them in one of closed tasks, and deletes them in a
  view showing both. The footer names which. `:delete` still always deletes.

## 1.9.0

### Minor Changes

- The tui can now change tasks as well as browse them.

  - `c` writes a new task in `$EDITOR` from a front matter template, and `e` opens
    the task under the cursor in it, with the tui handing the terminal over while
    the editor runs.
  - `v` selects a range, `V` a whole segment and `space` a single task, with the
    selection in magenta; `escape` clears it.
  - `d` deletes the selection, or the task under the cursor.
  - `:` (or `s`) opens a command line taking `:tag`, `:untag`, `:close`, `:open`
    and `:q`, applied to the selection or the task under the cursor.
  - The preview can sit on the right or at the bottom, or be hidden: `p` and `P`
    move it, and `preview: right | bottom | hidden` under `tui` in
    `tatr.config.yaml` sets where it starts.

## 1.8.1

### Patch Changes

- OIDC release candidate

## 1.8.0

### Minor Changes

- e4ea5c8: First release of `tatr-tui`, a terminal ui for tatr. It starts `tatr rpc` and
  talks to it over stdio, groups tasks into the segments set under `tui` in
  `tatr.config.yaml`, and previews each task's markdown beside the list or, below
  100 columns, on a screen of its own.
