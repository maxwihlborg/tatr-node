---
title:
  "patch: anchor edges drop the whitespace the caller spelled, breaking indented
  edits"
priority: 60
tags: cli
closed: true
---

Patching a task's nested Markdown list through MCP `update_task` keeps breaking
its indentation: bullets get nested one level too deep, or fall out to column 0.
Seen four times in a row while editing a task's indented `Grant flow` list. The
only reliable workaround was a `replace_range` whose anchors begin with no
whitespace (a top-level `- **Heading**` line), which rewrites the whole section.

## Cause

`spansOf` (`apps/cli/src/lib/patch.ts:64`) matches `anchor.trim()`, so a span
always starts at the anchor's first non-whitespace character and ends at its
last spelled one (`spanAt`, by design for the end). The text spliced in is used
verbatim. So whenever the anchor's edges spell whitespace, the caller and the
matcher disagree about where the span begins and ends:

- **Leading whitespace of `old_string` / `from` / `anchor`:** the body's own
  indentation before the span survives, and the indentation `new_string` brings
  is added on top of it.
- **Leading whitespace of `to`:** the exclusive end lands after the closing
  line's indentation, so that indentation falls inside the replaced range and is
  deleted.
- **Trailing whitespace of `old_string` (e.g. `\n`):** it isn't part of the
  span, so a `new_string` that ends with `\n` adds a blank line, which turns a
  tight list into a loose one.

The elastic interior (a run matches a run of any length) is fine and should
stay; only the edges are the problem.

## Repro

Body `"- a\n  - b\n  - c\n- d"` (run against `applyPatch`):

| op                                                       | result                            | expected                          |
| -------------------------------------------------------- | --------------------------------- | --------------------------------- |
| `replace` `"  - b"` → `"  - B"`                          | `- a\n    - B\n  - c\n- d`        | `- a\n  - B\n  - c\n- d`          |
| `replace_range` from `"  - b"` to `"  - c"`, `"  - x\n"` | `- a\n    - x\n- c\n- d`          | `- a\n  - x\n  - c\n- d`          |
| `insert_before` `"  - c"`, `"  - new\n"`                 | `- a\n  - b\n    - new\n- c\n- d` | `- a\n  - b\n  - new\n  - c\n- d` |
| `replace` `"  - b\n"` → `"  - B\n"`                      | `- a\n    - B\n\n  - c\n- d`      | `- a\n  - B\n  - c\n- d`          |

The formatter then makes it harder to spot. A first child bullet that came out
at 4 spaces is normalised back to 2 (it's simply a child), so the same mistake
sometimes looks fine. After a sibling, though, it becomes a grandchild and stays
wrong.

## Fix

Keep matching the trimmed needle, then widen the span by the whitespace the
anchor actually spelled at its edges:

- Leading whitespace in the anchor: extend `start` backwards over horizontal
  whitespace (`[ \t]`), stopping at a line start. Do this for `old_string`,
  `from`, `anchor` and also `to`, so the closing line keeps its indentation
  outside the range.
- Trailing whitespace in the anchor: extend `end` forwards over the body's
  whitespace, up to and including one newline.
- An anchor without edge whitespace behaves exactly as today.

## Tests (`apps/cli/src/lib/_test/patch.test.ts`)

- The four repro rows above, as `applyPatch` cases.
- An anchor wrapped by the formatter still matches (existing behaviour kept).
- An indented anchor in the middle of a line (no line start before it) is
  matched as today and doesn't swallow text.
- Update the `Anchor` description in `apps/cli/src/mcp/tools.ts` if the edge
  rule needs saying, e.g. "leading and trailing whitespace is honoured up to the
  line boundary".
