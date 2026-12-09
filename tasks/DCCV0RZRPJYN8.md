---
title: Command menu
priority: 50
tags: scope
closed: true
---

For some rarely used actions a command line like vim's would be useful.

`:` enters the command mode bottom left (hidden alias `s` since that is what I
use in vim for `:`). First pass no autocomplete (unless trivial).

```
:tag tag...
:untag tag...
```

## Selection

Actions apply to the selection, or to the task under the cursor when nothing is
selected, the way a vim range does.

- `v` starts a visual range at the cursor; moving (`j`/`k`/`g`/`G`/`[`/`]`)
  extends it, in display order, across segments.
- `V` selects the whole segment the cursor is in, so emptying Done is `Vd`.
- `x` toggles the task under the cursor, for picking scattered tasks.
- `escape` clears the selection.
- Selected tasks have their titles in magenta.

## Actions

- `d` deletes the selection (or the current task), replacing `:prune`. Needs a
  `Remove({ ids })` rpc, the rpc side of `tatr rm`, answering with the removed
  ids; afterwards the segments reload and the cursor lands after the range.
- `:tag` / `:untag` go through the existing `Update` rpc, one call per task.
  Tags are checked against `TaskTag` in the tui first, since the typed client
  refuses a bad one as a defect rather than an error.
- Results and errors show in the footer's notice line, which needs an info or
  error kind for its colour.

Open: whether `d` asks `Delete n tasks? y/n` in the footer, always or only for
more than one task. Tasks live in jj, so a delete can be undone.

## Command line

Parsed with a small table of name, aliases and a function from the words to an
action, rather than effect's cli parser, which prints help and errors to stdout
where the renderer is. The footer row becomes an `h.input` while it is open:
shortcuts are skipped while an editable has focus, so only `escape` needs
`whileTyping: true`, and the input's `enter` event runs the line.
