import { ViewDef } from "@tatr-node/contract";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { resolveViews } from "../views.ts";

const views = (...defs: ReadonlyArray<object>) =>
  defs.map((def) => Schema.decodeUnknownSync(ViewDef)(def));

const failure = (result: ReturnType<typeof resolveViews>) =>
  Result.isFailure(result) ? result.failure : undefined;

describe("resolveViews", () => {
  it("gives a view without sections one list of its own name", () => {
    const result = Result.getOrThrow(resolveViews(views({ name: "Done", status: "closed" })));

    expect(result[0]!.sections.map((section) => section.name)).toEqual(["Done"]);
    expect(result[0]!.except).toEqual([]);
  });

  it("replaces each except with the view it names, nested", () => {
    const result = Result.getOrThrow(
      resolveViews(
        views(
          { name: "Active", sections: [{ name: "Review", match: ".review" }] },
          { name: "Backlog", except: ["Active"] },
          { name: "Later", except: ["Backlog"] },
        ),
      ),
    );

    const later = result[2]!;
    expect(later.except.map((view) => view.name)).toEqual(["Backlog"]);
    expect(later.except[0]!.except.map((view) => view.name)).toEqual(["Active"]);
    expect(later.except[0]!.except[0]!.sections.map((section) => section.name)).toEqual(["Review"]);
  });

  it("fails on an except naming no view", () => {
    expect(failure(resolveViews(views({ name: "Backlog", except: ["Nope"] })))).toBe(
      "View Backlog excepts Nope, which is not a view",
    );
  });

  it("fails on views that except each other", () => {
    expect(
      failure(resolveViews(views({ name: "A", except: ["B"] }, { name: "B", except: ["A"] }))),
    ).toBe("Views except each other: A -> B -> A");
    expect(failure(resolveViews(views({ name: "A", except: ["A"] })))).toBe(
      "Views except each other: A -> A",
    );
  });

  it("fails on a name used twice", () => {
    expect(failure(resolveViews(views({ name: "A" }, { name: "A" })))).toBe(
      "Two views are named A",
    );
  });
});
