import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import type { Task } from "../../schema.ts";
import * as Expr from "../expr.ts";
import {
  and,
  compileQuery,
  every,
  Every,
  filter,
  not,
  or,
  predicate,
  type Program,
  some,
  Some,
  status,
} from "../query.ts";

function taskWith(tags: ReadonlyArray<string>, closed = false): Task {
  return {
    id: "DAM5X5AZMNQPG",
    info: { title: "a task", priority: 50, tags, closed },
    stat: {
      mtime: Option.none(),
      atime: Option.none(),
      birthtime: Option.none(),
      size: 0n,
    },
  } as unknown as Task;
}

const matches = (query: string, tags: ReadonlyArray<string>) =>
  Effect.map(compileQuery(query), (ops) => filter(taskWith(tags), ops));

describe("query", () => {
  it.effect("matches a tag by a prefix of it", () =>
    Effect.gen(function* () {
      expect(yield* matches("@plat", ["platform"])).toBe(true);
    }),
  );

  it.effect("matches the way fzf does, not just at the front", () =>
    Effect.gen(function* () {
      expect(yield* matches("@pfm", ["platform"])).toBe(true);
      expect(yield* matches("@mfp", ["platform"])).toBe(false);
    }),
  );

  it.effect("leaves '.' and ':' exact", () =>
    Effect.gen(function* () {
      expect(yield* matches(".plat", ["platform"])).toBe(false);
      expect(yield* matches(":plat", ["platform"])).toBe(false);
      expect(yield* matches(".platform", ["platform"])).toBe(true);
    }),
  );

  // the case the sigil exists for: '.foo' is only ever foo, '@foo' is either
  it.effect("is true when any one tag matches", () =>
    Effect.gen(function* () {
      expect(yield* matches("@foo", ["foobar"])).toBe(true);
      expect(yield* matches(".foo", ["foobar"])).toBe(false);
      expect(yield* matches("@foo", ["unrelated", "foo"])).toBe(true);
    }),
  );

  it.effect("composes with the rest of the grammar", () =>
    Effect.gen(function* () {
      expect(yield* matches("!@plat", ["platform"])).toBe(false);
      expect(yield* matches("@plat and prio eq 50", ["platform"])).toBe(true);
      expect(yield* matches("@plat or .nope", ["platform"])).toBe(true);
    }),
  );
});

const tag = (name: string): Program => [Expr.Op.Tag({ tag: name, fuzzy: false })];

describe("programs", () => {
  const bug = taskWith(["bug"]);
  const done = taskWith(["bug"], true);

  it("combines with and, or and not", () => {
    expect(filter(bug, and(tag("bug"), tag("cli")))).toBe(false);
    expect(filter(bug, or(tag("bug"), tag("cli")))).toBe(true);
    expect(filter(bug, not(tag("cli")))).toBe(true);
    expect(and(tag("cli"))(tag("bug"))).toEqual(and(tag("bug"), tag("cli")));
  });

  it("takes tasks by status, all constraining nothing", () => {
    const takes = (s: "open" | "closed" | "all") => [
      predicate(status(s))(bug),
      predicate(status(s))(done),
    ];

    expect(takes("open")).toEqual([true, false]);
    expect(takes("closed")).toEqual([false, true]);
    expect(takes("all")).toEqual([true, true]);
    expect(status("all")).toEqual(Option.none());
  });

  it("folds none to the identity, and one or more without it", () => {
    expect(filter(bug, Every.combineAll([]))).toBe(true);
    expect(filter(bug, Some.combineAll([]))).toBe(false);

    expect(Every.combineAll([tag("bug")])).toEqual(tag("bug"));
    expect(Some.combineAll([tag("bug"), tag("cli")])).toEqual(or(tag("bug"), tag("cli")));
  });

  it("skips absent constraints under every, and is none when all are", () => {
    expect(every([Option.none(), Option.some(tag("bug")), Option.none()])).toEqual(
      Option.some(tag("bug")),
    );
    expect(every([Option.some(tag("bug")), Option.some(tag("cli"))])).toEqual(
      Option.some(and(tag("bug"), tag("cli"))),
    );
    expect(every([Option.none(), Option.none()])).toEqual(Option.none());
  });

  it("lets an absent constraint take over under some", () => {
    expect(some([Option.some(tag("bug")), Option.none()])).toEqual(Option.none());
    expect(some([Option.some(tag("bug")), Option.some(tag("cli"))])).toEqual(
      Option.some(or(tag("bug"), tag("cli"))),
    );
    expect(predicate(some([]))(bug)).toBe(false);
  });
});
