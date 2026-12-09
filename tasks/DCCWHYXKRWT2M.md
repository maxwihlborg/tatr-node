---
title: Views in the tui
priority: 50
tags: active, scope, tui
closed: true
---

Split "which tasks" from "how they group": a view picks tasks with a `filter`
and a `status`, its `sections` group them. Today `segments` does both.

```yaml
tui:
  views:
    - name: Tasks
      filter: not .archived # a query, applied before sections
      status: open # open (default), closed or all
      sections:
        - name: In Progress
          match: .active
        - name: Backlog # no match: the rest
    - name: Done
      status: closed # no sections: one list
    - name: Archived
      filter: .archived
```

## Config

- A list rather than a map: number keys need a stable order, and a parsed yaml
  map moves number-like keys (`"2025"`) to the front. It also matches
  `segments`, and names need no quoting.
- `status` moves to the view; sections only `match` (keep a section `status`
  only as an override, if at all).
- A view without `sections` is one list, shown with its own name or no header.
- The filter is a query, so it is `not .archived` with the dot: a bare word is
  not a tag in the DSL.
- Without `views`, the top level `segments` is one unnamed view, so existing
  configs keep working.

## Evaluation (in the cli)

`Segment` takes the view's selection along with its sections, so composing
queries stays in the cli, the only thing that knows the DSL:

```
Segment({ filter: Option<string>, status, segments: Array<SegmentDef> })
```

- The cli applies `filter` and `status` first, then assigns sections as now. A
  broken filter is an `InvalidQuery` naming the filter rather than the first
  section; `InvalidQuery.segment` is already there for that.
- A contract `ViewDef` (`name`, `filter`, `status`,
  `sections: Array<SegmentDef>`) reads the yaml directly, as `SegmentDef` does,
  so the tui's config is `Array<ViewDef>` and a view minus its name is the
  payload.
- Section `status` goes, or stays only as an override within the view.
- Additive but silent against an old cli, which drops the unknown `filter` and
  answers unfiltered. Bump the contract to 1.1, so the handshake's
  `isCompatible` (server minor >= client minor) refuses an old cli by name.

Load lazily: fetch a view's segments when it is first shown, cache them, and
refetch after any write (where segments reload today).

## Switching

- `tab` / `shift+tab` step to the next and previous view, wrapping; `1`-`9` jump
  straight to one. `tab` in the list is free: the command line's own `tab`
  completion only fires while its input has focus.
- The header becomes a tab bar, `[1] Tasks · [2] Done · [3] Archived`, the
  current one highlighted with its count, in place of "n listed". With a single
  view there are no numbers (and the keys do nothing), just its name.
- Each view keeps its own cursor (view name to id), so switching back does not
  lose your place.
- Optional `tui.view` names the one to start on; otherwise the first.

## Afterwards

Soft delete needs nothing special once views exist: `d` running a configured
command line (`tag archived`) plus an Archived view, with `:delete` staying the
real one. That configurable `d` is a follow up.
