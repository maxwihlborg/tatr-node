# @tatr-node/tui

## 1.8.1

### Patch Changes

- OIDC release candidate

## 1.8.0

### Minor Changes

- e4ea5c8: First release of `tatr-tui`, a terminal ui for tatr. It starts `tatr rpc` and
  talks to it over stdio, groups tasks into the segments set under `tui` in
  `tatr.config.yaml`, and previews each task's markdown beside the list or, below
  100 columns, on a screen of its own.
