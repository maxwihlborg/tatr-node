# @tatr-node/tui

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
