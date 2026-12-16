import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { contractVersion, type Segments, TatrRpcs, type ViewQuery } from "@tatr-node/contract";
import { Effect, Fiber, FileSystem, Layer, Option, type Path, type Scope, Stream } from "effect";
import { RpcTest } from "effect/rpc";

import { shortestUniqueSuffixes } from "../../lib/abbrev.ts";
import * as Repo from "../../repo/repo.ts";
import { Repos } from "../../repo/repos.ts";
import { FileUtils, Formatter, Mint, TatrConfig } from "../../services/index.ts";
import { RpcHandlers } from "../handlers.ts";

/** A client talking to a repo of its own, held in memory. */
const clientInRepo = Effect.fnUntraced(function* (config = "taskDir: tasks\n") {
  const repo = yield* Repo.memory({
    configPath: "/repo/tatr.config.yaml",
    taskDir: "/repo/tasks",
    config: yield* Effect.orDie(TatrConfig.decodeYaml(config)),
  });

  const client = yield* RpcTest.makeClient(TatrRpcs).pipe(
    Effect.provide(
      RpcHandlers("/repo").pipe(Layer.provide(Layer.mergeAll(Repos.layerOf(repo), Mint.layer))),
    ),
  );

  return { client, repo };
});

/** A client on a repo on disk, in a directory that goes away with the test, for
 * what needs a file. */
const clientOnDisk = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped();
  const taskDir = `${root}/tasks`;

  yield* fs.writeFileString(`${root}/tatr.config.yaml`, "taskDir: tasks\n");
  yield* fs.makeDirectory(taskDir);

  const client = yield* RpcTest.makeClient(TatrRpcs).pipe(
    Effect.provide(
      RpcHandlers(root).pipe(
        Layer.provide(Layer.mergeAll(Repos.layer, Mint.layer)),
        Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

  return { client, taskDir };
});

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

type Status = "open" | "closed" | "all";

const segment = (name: string, match?: string, status?: Status) => ({
  name,
  match: Option.fromUndefinedOr(match),
  status: Option.fromUndefinedOr(status),
});

/** A View payload: open tasks unless said otherwise, no filter, no except. */
const view = (
  payload: {
    segments: ReadonlyArray<ReturnType<typeof segment>>;
    except?: ReadonlyArray<ViewQuery>;
  },
  filter?: string,
  status: Status = "open",
  name = "View",
): ViewQuery => ({
  name,
  filter: Option.fromUndefinedOr(filter),
  status,
  sections: payload.segments,
  except: payload.except ?? [],
});

/** Names, and the titles in each, as the tui would list them. */
const titlesOf = (result: Segments) =>
  result.segments.map(({ name, ids }) => [name, ids.map((id) => result.tasks[id]!.title)]);

describe("segments", () => {
  it.effect("hands back the config, keys the cli does not know included", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo(
          "taskDir: tasks\norder: [-priority]\ntui:\n  segment:\n    - name: Backlog\n",
        );
        const config = yield* client.Config();

        expect(config.taskDir).toBe("tasks");
        expect(config.order).toEqual(["-priority"]);
        expect(config["tui"]).toEqual({ segment: [{ name: "Backlog" }] });
      }),
    ),
  );

  it.effect("puts a task in the first segment it matches, in the configured order", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo("taskDir: tasks\norder: [-priority]\n");
        yield* client.Create({ title: "review low", priority: 10, tags: ["review", "scope"] });
        yield* client.Create({ title: "review high", priority: 90, tags: ["review"] });
        yield* client.Create({ title: "scoped", tags: ["scope"] });
        yield* client.Create({ title: "loose" });

        const result = yield* client.View(
          view({
            segments: [segment("Review", ".review"), segment("Todo", ".scope"), segment("Backlog")],
          }),
        );

        expect(titlesOf(result)).toEqual([
          ["Review", ["review high", "review low"]],
          ["Todo", ["scoped"]],
          ["Backlog", ["loose"]],
        ]);
      }),
    ),
  );

  it.effect("leaves out a task no segment takes, and closed ones unless asked for", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "loose" });
        const { id } = yield* client.Create({ title: "finished", tags: ["review"] });
        yield* client.Close({ id });

        const open = yield* client.View(view({ segments: [segment("Review", ".review")] }));
        const done = yield* client.View(
          view({
            segments: [segment("Review", ".review"), segment("Done", undefined, "closed")],
          }),
        );

        expect(titlesOf(open)).toEqual([["Review", []]]);
        expect(Object.keys(open.tasks)).toEqual([]);
        expect(titlesOf(done)).toEqual([
          ["Review", []],
          ["Done", ["finished"]],
        ]);
      }),
    ),
  );

  it.effect("names each id by the suffix ls would, closed tasks counted", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const a = yield* client.Create({ title: "a" });
        const b = yield* client.Create({ title: "b" });
        const closed = yield* client.Create({ title: "closed" });
        yield* client.Close(closed);

        const result = yield* client.View(view({ segments: [segment("All")] }));
        const expected = shortestUniqueSuffixes([a.id, b.id, closed.id]);

        expect(result.unique).toEqual({ [a.id]: expected.get(a.id), [b.id]: expected.get(b.id) });
      }),
    ),
  );

  it.effect("takes only what the view's filter and status pass", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "kept", tags: ["scope"] });
        yield* client.Create({ title: "archived", tags: ["scope", "archived"] });
        const { id } = yield* client.Create({ title: "closed", tags: ["scope"] });
        yield* client.Close({ id });

        const open = yield* client.View(
          view({ segments: [segment("Scope", ".scope")] }, "not .archived"),
        );
        const all = yield* client.View(
          view({ segments: [segment("Scope", ".scope")] }, "not .archived", "all"),
        );

        expect(titlesOf(open)).toEqual([["Scope", ["kept"]]]);
        expect(titlesOf(all)).toEqual([["Scope", ["closed", "kept"]]]);
      }),
    ),
  );

  it.effect("lets a section's status override the view's", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "open one" });
        const { id } = yield* client.Create({ title: "done one" });
        yield* client.Close({ id });

        const result = yield* client.View(
          view({ segments: [segment("Open"), segment("Done", undefined, "closed")] }),
        );

        expect(titlesOf(result)).toEqual([
          ["Open", ["open one"]],
          ["Done", ["done one"]],
        ]);
      }),
    ),
  );

  it.effect("reports a filter that does not parse without naming a segment", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const err = yield* Effect.flip(client.View(view({ segments: [segment("All")] }, "((")));

        expect(err._tag).toBe("InvalidQuery");
        expect(err.segment).toBeUndefined();
      }),
    ),
  );

  it.effect("names the segment whose match does not parse", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const err = yield* Effect.flip(
          client.View(view({ segments: [segment("Fine", ".ok"), segment("Broken", "((")] })),
        );

        expect(err._tag).toBe("InvalidQuery");
        expect(err.segment).toBe("Broken");
      }),
    ),
  );

  it.effect("leaves out what an excepted view shows", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "reviewing", tags: ["review"] });
        yield* client.Create({ title: "doing", tags: ["active"] });
        yield* client.Create({ title: "studio", tags: ["studio"] });
        yield* client.Create({ title: "loose" });

        const active = view(
          { segments: [segment("Review", ".review"), segment("In Progress", ".active")] },
          undefined,
          "open",
          "Active",
        );
        const result = yield* client.View(
          view({ segments: [segment("Studio", ".studio"), segment("Rest")], except: [active] }),
        );

        expect(titlesOf(result)).toEqual([
          ["Studio", ["studio"]],
          ["Rest", ["loose"]],
        ]);
      }),
    ),
  );

  it.effect("counts what an excepted view itself excepts", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "both", tags: ["a", "b"] });
        yield* client.Create({ title: "only b", tags: ["b"] });
        yield* client.Create({ title: "neither" });

        const a = view({ segments: [segment("A", ".a")] }, undefined, "open", "A");
        const b = view({ segments: [segment("B", ".b")], except: [a] }, undefined, "open", "B");
        const result = yield* client.View(view({ segments: [segment("Rest")], except: [b] }));

        // B shows only "only b", so "both" is left for this view.
        expect(titlesOf(result)).toEqual([["Rest", ["both", "neither"]]]);
      }),
    ),
  );

  it.effect("names the excepted view whose query does not parse", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const broken = view({ segments: [segment("Bad", "((")] }, undefined, "open", "Broken");
        const err = yield* Effect.flip(
          client.View(view({ segments: [segment("All")], except: [broken] })),
        );

        expect(err._tag).toBe("InvalidQuery");
        expect(err.view).toBe("Broken");
        expect(err.segment).toBe("Bad");
      }),
    ),
  );
});

describe("rpc", () => {
  it.effect("says which contract it speaks", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const handshake = yield* client.Handshake();

        expect(handshake.contract).toEqual(contractVersion);
      }),
    ),
  );

  it.effect("reads back a created task", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const { id } = yield* client.Create({ title: "Write tests", tags: ["rpc"], body: "Body." });
        const task = yield* client.Get({ id });

        expect(task.info).toEqual({
          title: "Write tests",
          priority: 50,
          tags: ["rpc"],
          closed: false,
        });
        expect(task.body.trim()).toBe("Body.");
      }),
    ),
  );

  it.effect("creates a task from the text an editor hands back", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const { id } = yield* client.CreateFromText({
          text: "---\ntitle: From an editor\npriority: 70\ntags: tui, Draft\n---\n\nThe body.\n",
        });
        const task = yield* client.Get({ id });

        expect(task.info).toEqual({
          title: "From an editor",
          priority: 70,
          tags: ["tui", "draft"],
          closed: false,
        });
        expect(task.body.trim()).toBe("The body.");
      }),
    ),
  );

  it.effect("locates a task's file, even one it cannot parse", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { client, taskDir } = yield* clientOnDisk();
        yield* fs.writeFileString(`${taskDir}/DABPE001081G8.md`, "no front matter\n");

        const { file } = yield* client.Locate({ id: "DABPE001081G8" });
        const missing = yield* Effect.flip(client.Locate({ id: "DABPE001081G0" }));

        expect(file.endsWith("/tasks/DABPE001081G8.md")).toBe(true);
        expect(missing._tag).toBe("TaskNotFound");
      }),
    ),
  );

  it.effect("removes tasks, and none when one of them is missing", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const a = yield* client.Create({ title: "a" });
        const b = yield* client.Create({ title: "b" });
        const kept = yield* client.Create({ title: "kept" });

        const missing = yield* Effect.flip(client.Remove({ ids: [a.id, "DABPE001081G0"] }));
        const { removed } = yield* client.Remove({ ids: [a.id, b.id] });
        const left = yield* client.Query({ query: "" });

        expect(missing._tag).toBe("TaskNotFound");
        expect(removed).toEqual([a.id, b.id]);
        expect(left.map((task) => task.id)).toEqual([kept.id]);
      }),
    ),
  );

  it.effect("refuses a draft without a title", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const err = yield* Effect.flip(
          client.CreateFromText({ text: "---\ntitle:\npriority: 50\ntags:\n---\n" }),
        );

        expect(err._tag).toBe("TaskParseError");
      }),
    ),
  );

  it.effect("queries with the dsl, in the configured order", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        yield* client.Create({ title: "low", priority: 10 });
        yield* client.Create({ title: "high", priority: 90, tags: ["bug"] });

        const all = yield* client.Query({ query: "" });
        const bugs = yield* client.Query({ query: ".bug" });

        expect(all.map((task) => task.info.title)).toEqual(["high", "low"]);
        expect(bugs.map((task) => task.info.title)).toEqual(["high"]);
      }),
    ),
  );

  it.effect("fails a query that does not parse as InvalidQuery", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const err = yield* Effect.flip(client.Query({ query: "((" }));

        expect(err._tag).toBe("InvalidQuery");
      }),
    ),
  );

  it.effect("adds and removes tags, and closes", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const { id } = yield* client.Create({ title: "a task", tags: ["one", "two"] });

        yield* client.Update({ id, title: "renamed", addTags: ["three"], removeTags: ["one"] });
        yield* client.Close({ id });
        yield* client.Update({ id, closed: false });
        yield* client.Update({ id, closed: true });

        expect((yield* client.Get({ id })).info).toEqual({
          title: "renamed",
          priority: 50,
          tags: ["two", "three"],
          closed: true,
        });
      }),
    ),
  );

  it.effect("changes many tasks in one call", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const a = yield* client.Create({ title: "a", tags: ["one"], body: "keep me" });
        const b = yield* client.Create({ title: "b", tags: ["one", "two"] });

        const { updated } = yield* client.UpdateMany({
          ids: [a.id, b.id],
          addTags: ["three"],
          removeTags: ["one"],
          priority: 10,
          closed: true,
        });

        const after = yield* Effect.forEach([a, b], ({ id }) => client.Get({ id }));

        expect(updated).toEqual([a.id, b.id]);
        expect(after.map((task) => task.info)).toEqual([
          { title: "a", priority: 10, tags: ["three"], closed: true },
          { title: "b", priority: 10, tags: ["two", "three"], closed: true },
        ]);
        expect(after[0]!.body.trim()).toBe("keep me");
      }),
    ),
  );

  it.effect("changes none of many when one is missing or broken", () =>
    run(
      Effect.gen(function* () {
        const { client, repo } = yield* clientInRepo();
        const { id } = yield* client.Create({ title: "a", tags: ["one"] });
        yield* repo.write("DABPE001081G8", "no front matter\n");

        const missing = yield* Effect.flip(
          client.UpdateMany({ ids: [id, "DABPE00ZZZZZZ"], addTags: ["two"] }),
        );
        const broken = yield* Effect.flip(
          client.UpdateMany({ ids: [id, "DABPE001081G8"], addTags: ["two"] }),
        );

        expect(missing._tag).toBe("TaskNotFound");
        expect(broken._tag).toBe("TaskParseError");
        expect((yield* client.Get({ id })).info.tags).toEqual(["one"]);
      }),
    ),
  );

  it.effect("names an id with no file as TaskNotFound", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const get = yield* Effect.flip(client.Get({ id: "DABPE001081G8" }));
        const close = yield* Effect.flip(client.Close({ id: "DABPE001081G8" }));

        expect(get._tag).toBe("TaskNotFound");
        expect(close._tag).toBe("TaskNotFound");
      }),
    ),
  );

  it.effect("fails a file it cannot parse, but still lists it", () =>
    run(
      Effect.gen(function* () {
        const { client, repo } = yield* clientInRepo();
        yield* repo.write("DABPE001081G8", "no front matter\n");

        const err = yield* Effect.flip(client.Get({ id: "DABPE001081G8" }));
        const listed = yield* client.Query({ query: "" });

        expect(err._tag).toBe("TaskParseError");
        expect(listed.map((task) => task.id)).toEqual(["DABPE001081G8"]);
      }),
    ),
  );

  it.live("streams a change to the task dir", () =>
    run(
      Effect.gen(function* () {
        const { client } = yield* clientInRepo();
        const first = yield* client
          .Watch()
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped);

        // Give the watcher a moment to be installed before writing.
        yield* Effect.sleep("100 millis");
        const { id } = yield* client.Create({ title: "watched" });
        const [change] = yield* Fiber.join(first).pipe(Effect.timeout("5 seconds"));

        expect(change).toEqual({ id, kind: "changed" });
      }),
    ),
  );
});
