# tatr-tui

A terminal ui for [tatr](https://github.com/maxwihlborg/tatr-node), the task
tracker that reads its tasks from markdown files.

<img src="./tui.gif" alt="tatr-tui browsing the tasks of this repo" width="860">

```
pnpm add -g tatr-node @tatr-node/tui
tatr-tui
```

It needs node 26 or newer, for the FFI that OpenTUI's renderer loads, and the
`tatr` cli on `$PATH`: the tui holds no task logic of its own.

## How it works

`tatr-tui` starts `tatr rpc` where it was run and talks to it over stdio, so the
cli stays the only thing that reads task files or knows the query language. The
first call is a handshake, and a cli speaking a contract the tui does not
understand is refused with both versions named rather than failing halfway
through. `--dir` (or `-C`) starts it somewhere else, and `--tatr-bin` (or
`TATR_BIN`) runs a cli other than the `tatr` on `$PATH`:

```
tatr-tui -C ~/code/other-repo
tatr-tui handshake            # what the cli on $PATH answers with
TATR_BIN=~/bin/tatr-next tatr-tui
```

## Views

Views are set in the `tui` section of `tatr.config.yaml`. Each one picks its
tasks with `filter` and `status`, and groups them into `sections`:

```yaml
tui:
  views:
    - name: Tasks
      filter: not .archived
      status: open
      sections:
        - name: In Progress
          match: .active
        - name: Todo
          match: .scope
        - name: Backlog
    - name: Done
      status: closed
    - name: Archived
      filter: .archived
```

`filter` and `match` are queries in the same language `tatr ls` takes, so a tag
is written with its dot. `status` is `open`, `closed` or `all`, and a view
without one shows all of them. A section can give its own `status`, which
replaces the view's. A task lands in the first section that takes it, so a
section without a `match` placed last collects everything left over; one no
section takes is not shown. A view without sections is one list.

`except` leaves out the tasks other views show, so a backlog need not restate
the matches of the view before it:

```yaml
- name: Active
  status: open
  sections:
    - name: Review
      match: .review
    - name: In Progress
      match: .active
- name: Backlog
  status: open
  except: [Active]
```

A view shows a task when its `filter` and `status` pass, a section takes it,
and no view it excepts shows it, so an excepted view's own `except` counts too.

`tab` and `shift+tab` step through the views, and `1` to `9` jump to one. Each
view keeps its own cursor.

Without `views`, every open task is a single list.

Ids are shown the way `tatr ls` shows them, with the shared head greyed and the
part that names the task highlighted.

## Keys

| Key             | Action                                     |
| --------------- | ------------------------------------------ |
| `j` / `k`       | Move the cursor                            |
| `g` / `G`       | First and last task                        |
| `[` / `]`       | Previous and next section                  |
| `tab` / `1`–`9` | Next view, or the one numbered             |
| `J` / `K`       | Scroll the preview                         |
| `p` / `P`       | Preview on the right, at the bottom        |
| `c`             | Write a new task in `$EDITOR`              |
| `e`             | Edit the task under the cursor             |
| `v`             | Select a range; `v` again keeps it         |
| `V`             | Select the whole segment, again to let go  |
| `space`         | Select or unselect one task                |
| `d`             | Close, reopen or delete, by the view       |
| `:` / `s`       | Command line                               |
| `t` / `u`       | Command line with `tag` / `untag` typed    |
| `enter` / `l`   | Open the preview, below 100 columns        |
| `esc`           | Back out: command line, preview, selection |
| `h`             | Back to the list                           |
| `q`             | Quit                                       |

The mouse works too: clicking a task moves the cursor to it, and the wheel
scrolls the list and the preview.

`d` and the command line act on the selection, shown in magenta, or on the task
under the cursor when nothing is selected. `d` takes them out of the view: it
closes them in a view of open tasks, reopens them in one of closed tasks, and
deletes them in a view showing both, which is what a view without a `status`
shows. Deleting does not ask: the task files are in your repo, so version
control can bring them back. The command line takes
`:tag <tags>`, `:untag <tags>`, `:priority <n>`, `:close`, `:open`, `:delete` and `:quit`. As in vim, any
prefix only one command starts with will do, so `:t bug` tags and `:q` quits.
`tab` completes the command and, after `:tag` or `:untag`, the tag: one match is
filled in whole, several as far as they agree, and `tab` again steps through
them.

From 100 columns up the preview sits beside the list, on the right or below it,
or starts hidden, as `preview: right | bottom | hidden` in the `tui` section
says (right when left out). `p` and `P` move it, and pressing the one it is
already at hides it. Below 100 columns, or with the preview hidden, it takes the
whole screen instead.

## Drafts

`c` opens a draft of the front matter in `$EDITOR`, and `draft` in the `tui`
section says what it starts with. `title`, `tags` and `priority` are filled in,
and any other key is carried into the draft as it is:

```yaml
tui:
  draft:
    tags: scope, bug # or [scope, bug]
    priority: 30
    estimate: S
```

Left out, the draft has an empty `title` and `tags` and a `priority` of 50.
Closing the editor on a draft left as it was creates nothing.

## License

MIT, see
[LICENSE](https://github.com/maxwihlborg/tatr-node/blob/main/LICENSE).
