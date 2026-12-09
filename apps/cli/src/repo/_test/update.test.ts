import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Stream } from "effect";

import { AutoTags } from "../../lib/auto-tags.ts";
import { Markers } from "../../lib/marker.ts";
import { TatrConfig, type TatrContext } from "../../services/config-service.ts";
import * as Repo from "../repo.ts";

const ID = "DABPE001081G8";

/** A repo of one task, held in memory. */
const withTask = Effect.fnUntraced(function* (body: Option.Option<string>) {
  const context: TatrContext = {
    configPath: "/repo/tatr.config.yaml",
    taskDir: "/repo",
    config: TatrConfig.make({
      taskDir: ".",
      formatter: Option.none(),
      order: [],
      markers: new Markers({}),
      autoTags: new AutoTags({}),
    }),
  };

  const repo = yield* Repo.memory(context);

  yield* Repo.create(repo, ID, {
    title: "A task",
    tags: Option.some(["one"]),
    priority: Option.none(),
    body,
  });

  return { repo, read: () => Stream.mkString(Stream.decodeText(repo.read(ID))) };
});

describe("Repo.update", () => {
  it.effect("leaves a file it changes nothing in byte for byte", () =>
    Effect.gen(function* () {
      const { repo, read } = yield* withTask(Option.some("The body."));
      const before = yield* read();

      yield* Repo.update(repo, ID, (task) => task);

      expect(yield* read()).toBe(before);
    }),
  );

  it.effect("writes a replaced body the way a created one is written", () =>
    Effect.gen(function* () {
      const written = yield* withTask(Option.some("The body."));
      const expected = yield* withTask(Option.some("Something else."));

      yield* Repo.update(written.repo, ID, (task) => ({
        info: task.info,
        body: "\nSomething else.\n",
      }));

      // Trailing whitespace aside: `Codec.encodeNew` ends a new file with blank
      // lines a rewrite has no reason to reproduce, and the formatter that runs
      // over both takes them off anyway.
      expect((yield* written.read()).trimEnd()).toBe((yield* expected.read()).trimEnd());
    }),
  );

  it.effect("appends under what is already there", () =>
    Effect.gen(function* () {
      const { repo, read } = yield* withTask(Option.some("The body."));

      yield* Repo.update(repo, ID, (task) => ({
        info: task.info,
        body: `${task.body.trimEnd()}\n\nA correction.\n`,
      }));

      expect(yield* read()).toContain("The body.\n\nA correction.\n");
    }),
  );

  it.effect("keeps front matter keys outside the schema", () =>
    Effect.gen(function* () {
      const { repo, read } = yield* withTask(Option.some("The body."));

      yield* repo.write(ID, (yield* read()).replace("title:", "author: max\ntitle:"));

      yield* Repo.update(repo, ID, (task) => ({
        info: { ...task.info, title: "Renamed" },
        body: task.body,
      }));

      const after = yield* read();

      expect(after).toContain("author: max");
      expect(after).toContain("title: Renamed");
    }),
  );
});
