---
"@tatr-node/tui": minor
---

First release of `tatr-tui`, a terminal ui for tatr. It starts `tatr rpc` and
talks to it over stdio, groups tasks into the segments set under `tui` in
`tatr.config.yaml`, and previews each task's markdown beside the list or, below
100 columns, on a screen of its own.
