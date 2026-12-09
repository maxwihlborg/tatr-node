import type { Segments, TaskStatus } from "@tatr-node/contract";

/** Every id in display order: segment by segment, each in the repo's order. */
export const ordered = (segments: Segments) => segments.segments.flatMap((segment) => segment.ids);

/** Every tag a listed task carries, for completing `:tag` and `:untag`. */
export const tagsOf = (segments: Segments) => [
  ...new Set(Object.values(segments.tasks).flatMap((task) => task.tags)),
];

/** What `d` does in a view. It takes its targets out of the view: closing them
 * where only open tasks show, reopening them where only closed ones do, and
 * deleting them where both do. */
export const dropOf = (status: TaskStatus) =>
  status === "open" ? "close" : status === "closed" ? "reopen" : "delete";
export type Drop = ReturnType<typeof dropOf>;

export const count = (n: number) => (n === 1 ? "1 task" : `${n} tasks`);

export type MoveTarget = "next" | "previous" | "first" | "last" | "nextSegment" | "previousSegment";

/** Where a move lands, clamped at both ends of the list. */
export const target = (segments: Segments, cursor: string | null, to: MoveTarget) => {
  switch (to) {
    case "next":
      return offset(segments, cursor, 1);
    case "previous":
      return offset(segments, cursor, -1);
    case "first":
      return ordered(segments)[0] ?? null;
    case "last":
      return ordered(segments).at(-1) ?? null;
    case "nextSegment":
      return segmentJump(segments, cursor, 1);
    case "previousSegment":
      return segmentJump(segments, cursor, -1);
  }
};

const offset = (segments: Segments, cursor: string | null, delta: number) => {
  const all = ordered(segments);
  const index = all.indexOf(cursor ?? "");
  return all[Math.min(Math.max(index + delta, 0), all.length - 1)] ?? null;
};

/** The first task of the next (or previous) segment that has any. */
const segmentJump = (segments: Segments, cursor: string | null, delta: 1 | -1) => {
  const filled = segments.segments.filter((segment) => segment.ids.length > 0);
  const current = filled.findIndex((segment) => segment.ids.includes(cursor ?? ""));
  const target = filled[Math.min(Math.max(current + delta, 0), filled.length - 1)];
  return target?.ids[0] ?? cursor;
};

export interface SelectionState {
  readonly segments: Segments;
  readonly selectedId: string | null;
  readonly anchor: string | null;
  readonly marked: ReadonlyArray<string>;
}

/** The marked tasks and the visual range, together. */
export const selection = ({ segments, selectedId, anchor, marked }: SelectionState) => {
  const all = ordered(segments);
  const from = anchor === null ? -1 : all.indexOf(anchor);
  const to = all.indexOf(selectedId ?? "");
  const range =
    from === -1 || to === -1 ? [] : all.slice(Math.min(from, to), Math.max(from, to) + 1);
  return new Set([...marked, ...range]);
};

/** What an action applies to: the selection, or the cursor when there is none,
 * the way a vim command takes a range or the current line. */
export const targets = (state: SelectionState) => {
  const chosen = selection(state);
  return chosen.size > 0
    ? ordered(state.segments).filter((id) => chosen.has(id))
    : state.selectedId === null
      ? []
      : [state.selectedId];
};

/** The first task still there after the last removed one, or else before it. */
export const afterRemoving = (
  before: Segments,
  after: Segments,
  removed: ReadonlyArray<string>,
) => {
  const left = new Set(ordered(after));
  const all = ordered(before);
  const last = Math.max(...removed.map((id) => all.indexOf(id)));
  return (
    all.slice(last + 1).find((id) => left.has(id)) ??
    all
      .slice(0, last)
      .reverse()
      .find((id) => left.has(id)) ??
    ordered(after)[0] ??
    null
  );
};
