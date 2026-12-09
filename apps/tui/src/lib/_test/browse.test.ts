import { Segments, TaskInfo } from "@tatr-node/contract";
import { describe, expect, it } from "vitest";

import { afterRemoving, dropOf, selection, tagsOf, target, targets } from "../browse.ts";

/** Segments by name, each task titled after its id. */
const segmentsOf = (groups: Record<string, string[]>, tags: Record<string, string[]> = {}) =>
  Segments.make({
    tasks: Object.fromEntries(
      Object.values(groups)
        .flat()
        .map((id) => [
          id,
          TaskInfo.make({ title: id, priority: 50, tags: tags[id] ?? [], closed: false }),
        ]),
    ),
    unique: {},
    segments: Object.entries(groups).map(([name, ids]) => ({ name, ids })),
  });

const segments = segmentsOf({ Active: ["a", "b"], Empty: [], Backlog: ["c", "d", "e"] });

describe("target", () => {
  it("moves through segments in display order and clamps at both ends", () => {
    expect(target(segments, "b", "next")).toBe("c");
    expect(target(segments, "a", "previous")).toBe("a");
    expect(target(segments, "e", "next")).toBe("e");
    expect(target(segments, "c", "first")).toBe("a");
    expect(target(segments, "a", "last")).toBe("e");
  });

  it("jumps to the first task of the next segment that has any", () => {
    expect(target(segments, "a", "nextSegment")).toBe("c");
    expect(target(segments, "d", "previousSegment")).toBe("a");
    expect(target(segments, "d", "nextSegment")).toBe("c");
  });
});

describe("selection", () => {
  it("joins the visual range and the marked tasks", () => {
    const state = { segments, selectedId: "c", anchor: "b", marked: ["e"] };
    expect([...selection(state)].sort()).toEqual(["b", "c", "e"]);
  });

  it("runs the range either way from the anchor", () => {
    const state = { segments, selectedId: "a", anchor: "c", marked: [] };
    expect([...selection(state)].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("targets", () => {
  it("takes the selection in display order", () => {
    expect(targets({ segments, selectedId: "a", anchor: null, marked: ["e", "b"] })).toEqual([
      "b",
      "e",
    ]);
  });

  it("falls back to the cursor, as a vim command takes the current line", () => {
    expect(targets({ segments, selectedId: "d", anchor: null, marked: [] })).toEqual(["d"]);
    expect(targets({ segments, selectedId: null, anchor: null, marked: [] })).toEqual([]);
  });
});

describe("afterRemoving", () => {
  it("lands on the first task left after the removed ones", () => {
    const after = segmentsOf({ Active: ["a"], Backlog: ["d", "e"] });
    expect(afterRemoving(segments, after, ["b", "c"])).toBe("d");
  });

  it("falls back to the one before when nothing is left after", () => {
    const after = segmentsOf({ Active: ["a", "b"], Backlog: ["c"] });
    expect(afterRemoving(segments, after, ["d", "e"])).toBe("c");
  });

  it("has nowhere to land once everything is gone", () => {
    expect(afterRemoving(segments, segmentsOf({}), ["a", "b", "c", "d", "e"])).toBeNull();
  });
});

describe("tagsOf", () => {
  it("lists every tag once", () => {
    const tagged = segmentsOf({ All: ["a", "b"] }, { a: ["bug", "tui"], b: ["tui"] });
    expect(tagsOf(tagged).sort()).toEqual(["bug", "tui"]);
  });
});

describe("dropOf", () => {
  it("takes tasks out of the view by its status", () => {
    expect(dropOf("open")).toBe("close");
    expect(dropOf("closed")).toBe("reopen");
    expect(dropOf("all")).toBe("delete");
  });
});
