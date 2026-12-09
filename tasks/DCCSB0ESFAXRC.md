---
title: Tatr TUI
priority: 50
tags: active
closed: true
---

A separate `tatr-tui` built on top of the `tatr rpc` command

## Keys

| Key       | Action                       |
| --------- | ---------------------------- |
| `j` / `k` | Move the selection           |
| `J` / `K` | Scroll the preview           |
| `[` / `]` | Jump between segments        |
| `enter`   | Open the preview when narrow |

## Segments

```ts
const segments: ReadonlyArray<SegmentDef> = [
  { name: "Active", match: Option.some(".active"), status: "open" },
  { name: "Backlog", match: Option.none(), status: "open" },
];

export function isOpen(task: TaskInfo): boolean {
  return !task.closed;
}
```
