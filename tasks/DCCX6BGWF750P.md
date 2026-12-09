---
title: "d follows the view's status: close, reopen or delete"
priority: 50
tags: tui, scope
closed: true
---

`d` stops always deleting and moves its targets out of the view instead, by the
view's `status`:

| view status | `d`    |
| ----------- | ------ |
| `open`      | close  |
| `closed`    | reopen |
| `all`       | delete |

- Closing is the archive, so this replaces the configurable soft delete noted as
  a follow up in [[DCCWHYXKRWT2M]].
- The footer names what `d` does in the current view: `d close`, `d reopen`,
  `d delete`.
- Runs through `ApplyChange` with `closed`, so the notice reads `Closed 2 tasks`
  and the cursor moves on as after a removal.
