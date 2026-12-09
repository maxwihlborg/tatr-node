import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Fiber, Layer, Option, Stream } from "effect";

import { AutoTags } from "../../lib/auto-tags.ts";
import { Markers } from "../../lib/marker.ts";
import { TatrConfig, type TatrContext } from "../../services/config-service.ts";
import { FileUtils } from "../../services/file-utils.ts";
import { Formatter } from "../../services/formatter.ts";
import * as Repo from "../repo.ts";
import { Repos } from "../repos.ts";

const context = (rules: Record<string, ReadonlyArray<string>> = {}): TatrContext => ({
  configPath: "/repo/tatr.config.yaml",
  taskDir: "/repo/tasks",
  config: TatrConfig.make({
    taskDir: "tasks",
    formatter: Option.none(),
    order: ["-priority", "title"],
    markers: new Markers({}),
    autoTags: new AutoTags(rules),
  }),
});

const fields = (title: string, body?: string) => ({
  title,
  tags: Option.none(),
  priority: Option.none(),
  body: Option.fromUndefinedOr(body),
});

const memory = (files: Record<string, string> = {}) => Repo.memory(context(), files);

describe("Repo.resolve", () => {
  it.effect(
    "takes an exact id, a unique suffix, and names the candidates of an ambiguous one",
    () =>
      Effect.gen(function* () {
        const repo = yield* memory({
          DCCX0000000AB: "---\ntitle: first\n---\n",
          DCCX0000001AB: "---\ntitle: second\n---\n",
          DCCX0000002CD: "---\ntitle: third\n---\n",
        });

        expect(yield* Repo.resolve(repo, "DCCX0000000AB")).toBe("DCCX0000000AB");
        expect(yield* Repo.resolve(repo, "cd")).toBe("DCCX0000002CD");

        const ambiguous = yield* Effect.flip(Repo.resolve(repo, "ab"));
        expect(ambiguous._tag).toBe("TaskIdError");
        expect(ambiguous._tag === "TaskIdError" && ambiguous.candidates).toEqual([
          { id: "DCCX0000000AB", title: "first" },
          { id: "DCCX0000001AB", title: "second" },
        ]);
      }),
  );
});

describe("Repo.create", () => {
  it.effect("writes a new task and refuses an id already taken", () =>
    Effect.gen(function* () {
      const repo = yield* memory();
      const task = yield* Repo.create(repo, "DCCX0000000AB", fields("new", "a body"));

      expect(task.info.title).toBe("new");
      expect((yield* Repo.read(repo, "DCCX0000000AB")).body).toBe("\na body\n\n\n");

      const again = yield* Effect.flip(Repo.create(repo, "DCCX0000000AB", fields("again")));
      expect(again._tag).toBe("TaskAlreadyExistError");
    }),
  );
});

describe("Repo.list", () => {
  it.effect("lists a task whose front matter does not read as a broken placeholder", () =>
    Effect.gen(function* () {
      const repo = yield* memory({
        DCCX0000000AB: "---\ntitle: fine\n---\n",
        DCCX0000001AB: "no front matter\n",
        DCCX0000002AB: "---\ntitle: [\n---\n",
      });

      const titles = Array.from(yield* Stream.runCollect(Repo.list(repo)), (task) => [
        task.id,
        task.info.title,
        task.info.priority,
      ]);

      expect(titles).toEqual([
        ["DCCX0000000AB", "fine", 50],
        ["DCCX0000001AB", "!! BROKEN, MISSING FRONTMATTER !!", 999],
        ["DCCX0000002AB", "!! BROKEN, INVALID FRONTMATTER !!", 999],
      ]);
    }),
  );
});

describe("Repos.layer", () => {
  const Services = Repos.layer.pipe(
    Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
    Layer.provideMerge(NodeServices.layer),
  );

  it.live("round trips a task on disk and watches the task dir", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${root}/tatr.config.yaml`, "taskDir: tasks\n");
      yield* fs.makeDirectory(`${root}/tasks`);

      const repo = yield* (yield* Repos).at(root);
      const first = yield* repo.watch.pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped);
      // Give the watcher a moment to be installed before writing.
      yield* Effect.sleep("100 millis");

      yield* Repo.create(repo, "DCCX0000000AB", fields("on disk"));

      expect(repo.locate("DCCX0000000AB")).toEqual(
        Option.some(`${repo.context.taskDir}/DCCX0000000AB.md`),
      );
      expect((yield* Repo.read(repo, "DCCX0000000AB")).info.title).toBe("on disk");
      const [change] = yield* Fiber.join(first).pipe(Effect.timeout("5 seconds"));
      expect(change).toEqual({ id: "DCCX0000000AB", kind: "changed" });
    }).pipe(Effect.scoped, Effect.provide(Services)),
  );
});
