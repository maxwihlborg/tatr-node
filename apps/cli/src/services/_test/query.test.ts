import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import type { Task } from "../../schema.ts";
import { compileQuery, filter } from "../query.ts";

function taskWith(tags: ReadonlyArray<string>): Task {
  return {
    id: "DAM5X5AZMNQPG",
    file: "/repo/tasks/DAM5X5AZMNQPG.md",
    info: { title: "a task", priority: 50, tags, closed: false },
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
