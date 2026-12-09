---
title: Contract rpc
priority: 50
tags: scope, rpc
closed: true
---

We now have a tui stub package, the idea is that tui gets its data by spawning
the main cli with a `tatr rpc` subcommand and talking to it over stdio via a
shared `@tatr-node/contract` package.

The loose coupling is the point: the tui bundles only the contract and the ui,
never the services, and anything else can speak the same protocol. That holds as
long as the contract is treated as the thing that is versioned, and changes
rarely once shipped.

## Contract

`@tatr-node/contract` holds `TaskInfo` (moved out of `apps/cli/src/schema.ts`)
and an `RpcGroup`. The cli implements the handlers over `AppService` and serves
them on stdio, the same way `src/lsp/` serves its group.

Keep v1 to primitives, so it really does change rarely:

```
Handshake({}) -> { contract: { major, minor }, cli: string }
Query({ query: string }) -> Array<{ id: string, info: TaskInfo }>
Get({ id: string }) -> { id: string, info: TaskInfo, body: string }
Create({ title: string, tags?: Array<string>, priority?: number, body?: string }) -> { id: string }
Update({ id: string, title?, priority?, addTags?: Array<string>, removeTags?: Array<string>, body? })
Close({ id: string })
Watch({}) -> Stream<{ id: string, kind: "changed" | "removed" }>
```

- Only the cli knows the query DSL, so anything evaluated in it is an rpc: a
  front end never parses a query or an order itself. See Segments below.
- `Tag`/`Untag` fold into one `Update` patch, as the mcp `update_task` does.
  Tags are `Array<string>` on the wire; the comma join is a file detail.
- Ids are full ids only. The tui always holds canonical ids from `Query`, so
  suffix resolution and the ambiguity prompt stay in the cli and mcp layers.
- `Watch` streams changes from the task dir, so the browser updates when a task
  is edited in `$EDITOR`.

## Segments

Grouping is queries, so it lives in the cli and every front end gets it for
free. The definitions come from the front end, the cli only evaluates them:

```
Config({}) -> RepoConfig  // known fields + unknown keys as Json (StructWithRest)
Segment({ segments: Array<{ name, match?, status? }> }) -> Segments
  // { tasks: Record<id, TaskInfo>, segments: Array<{ name, ids: Array<id> }> }
WatchSegments(<same payload>) -> Stream<Snapshot { ... } | Patch { ops: JsonPatch }>
```

- `Config` hands back the whole config, unknown keys included. The tui decodes
  `tui` with its own schema, so a mistake there breaks the tui and not
  `tatr ls`. `TatrConfig` is a `StructWithRest` for that, as `TaskInfo` is.
- The tui config names segments by query:

  ```yaml
  tui:
    segment:
      - { name: Review, match: .review }
      - { name: Active, match: .active }
      - { name: Todo, match: .scope }
      - { name: Done, status: closed }
      - { name: Backlog }
  ```

  First matching segment wins, in order. A missing `match` takes every task its
  `status` (default `open`) allows, so a last one is the catch all; a task no
  segment takes is left out. A query that does not compile is `InvalidQuery`
  naming the segment.

- `Segment` is the one shot form (first render, scripts, the nvim plugin).
- `WatchSegments` sends a `Snapshot` first, then one message per real change:
  the server debounces the task dir watch (~50-100ms, one save is several fs
  events), recomputes, and skips an unchanged result. The tui renders the latest
  state and keeps selection by id.
- Patches are effect's `JsonPatch` (`get`/`apply` over `Schema.Json`, no new
  dependency). The server diffs the encoded snapshot against the previous one;
  the client applies to its encoded copy and decodes again, which keeps it typed
  and doubles as validation (a patch that does not decode means ask for a fresh
  snapshot). Both variants are in the contract from v1 even while the server
  sends only snapshots, since adding `Patch` later would hand old clients a
  variant they cannot decode.
- `JsonPatch.get` diffs arrays by index with no move detection, so a new top
  task rewrites the rest of its segment. Key the snapshot by id to keep patches
  small, e.g. `tasks: Record<id, TaskInfo>` plus
  `segments: Array<{ name, ids: Array<id> }>`: a title edit is then one
  `replace` at `/tasks/<id>/info/title` and only the short id lists shift.
  Settle that shape before v1 ships, it is what the contract carries.
- Changes to `tatr.config.yaml` itself (the `order`, the segments) are not
  watched; a restart picks them up. A `WatchConfig` could come later.
- `Watch` stays as the low level stream for front ends that do not segment, or
  goes until something uses it.

## Compatibility

- `Handshake` is the first call. The tui refuses to start on a contract major
  mismatch, with a message naming both versions, instead of failing on a decode
  deep in the ui.
- Additive changes only: new optional fields and new methods, never renames or
  narrowed fields. `Schema.Struct` drops unknown keys on decode, so an older tui
  keeps reading a newer cli's replies.
- The tui finds `tatr` on `$PATH`, as it would `fzf` or `$EDITOR`; `Handshake`
  covers a wrong version.

## Versioning

cli and tui stay in the changesets `fixed` group and ship in lockstep; the
contract version is what `Handshake` checks, since the `tatr` on `$PATH` is not
necessarily the one released alongside the tui. `@tatr-node/contract` is
published if anything outside the repo will speak `tatr rpc`; core stays private
and bundled.

## Status

Done: `@tatr-node/contract` (built to `dist`, errors moved in with
`Schema.Defect` causes), `tatr rpc` serving `Handshake`, `Query`, `Get`,
`Create`, `Update`, `Close`, `Watch` with tests, and the tui's `TatrClient`
(spawns `tatr rpc` over `ChildProcessSpawner`, handshake checked on
construction) with `TatrService.openTasks` feeding a plain list.

Also done: `Config` (the decoded config as a `StructWithRest`, unknown keys such
as `tui` passed through as `Json`) and `Segment` (one shot, id keyed
`Segments`). The config shape landed as
`tui.segment: [{ name, match?, status? }]`: `match` is a query, missing or null
meaning every task; `status` is `open | closed | all`, default `open`; first
match wins and a task no segment takes is left out. The contract's `SegmentDef`
reads that yaml directly, so the tui's `TuiConfig` is just `Array(SegmentDef)`.
The tui renders the segments as a grouped list.

Left: `WatchSegments` (snapshot first, `Patch` later) and the tui updating live
from it.
