# tatr-node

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
