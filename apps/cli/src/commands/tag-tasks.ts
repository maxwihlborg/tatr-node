import { Array, Console, Effect, Layer, Option, Result, Stream, pipe } from "effect";
import { Command, Flag } from "effect/cli";

import { queryArgument, statusFlag, tagFlag } from "../common/flags.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import type { Task } from "../schema.ts";
import { FileUtils, Formatter, Query } from "../services/index.ts";

const TagLayer = Repos.layer.pipe(Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)));

const query = queryArgument({ description: "Query DSL, which tasks to rewrite" });

const tags = tagFlag({ description: "Tag to move, repeatable" });

const status = Flag.optional(
  statusFlag({ description: "Which tasks to rewrite, by their 'closed' front matter" }),
);

interface Rewrite {
  moved(task: Task): ReadonlyArray<string>;
  next(current: ReadonlyArray<string>): ReadonlyArray<string>;
  report(id: string, moved: ReadonlyArray<string>): string;
}

interface TagMoveCommandParams {
  readonly query: Option.Option<string>;
  readonly status: Option.Option<"open" | "closed" | "all">;
}

const rewriteTags = Effect.fnUntraced(function* (params: TagMoveCommandParams, rewrite: Rewrite) {
  if (Option.isNone(params.query) && Option.isNone(params.status)) {
    process.exitCode = 1;
    return yield* Console.log("Pass a query or a status, tags move on what they match");
  }

  const repo = yield* (yield* Repos).here;
  const wanted = Option.getOrElse(params.status, () => "open");

  let program = Repo.list(repo);

  if (wanted !== "all") {
    program = Stream.filter(program, (task) => task.info.closed === (wanted === "closed"));
  }

  if (Option.isSome(params.query)) {
    program = Stream.filter(program, Query.filter(yield* Query.compileQuery(params.query.value)));
  }

  const matched = yield* pipe(
    program,
    Stream.filterMap((task) => {
      const moved = rewrite.moved(task);
      return moved.length > 0 ? Result.succeed({ id: task.id, moved }) : Result.failVoid;
    }),
    Stream.runCollect,
  );

  if (matched.length === 0) {
    return yield* Console.log("No task to rewrite");
  }

  // All at once, so the formatter runs once and one broken task writes none.
  yield* Repo.updateMany(
    repo,
    matched.map(({ id }) => id),
    (task) => ({ info: { ...task.info, tags: rewrite.next(task.info.tags) }, body: task.body }),
  );

  for (const { id, moved } of matched) {
    yield* Console.log(rewrite.report(id, moved));
  }
});

export const tagTasks = pipe(
  Command.make("tag", { query, tags, status }),
  Command.withDescription("Add tags to every task matching a query"),
  Command.withHandler((params) =>
    rewriteTags(params, {
      moved: (task) => Array.difference(params.tags, task.info.tags),
      next: (current) => Array.union(current, params.tags),
      report: (id, added) => `Tagged ${id} with ${added.join(", ")}`,
    }),
  ),
  Command.provide(TagLayer),
);

export const untagTasks = pipe(
  Command.make("untag", { query, tags, status }),
  Command.withDescription("Remove tags from every task matching a query"),
  Command.withHandler((params) =>
    rewriteTags(params, {
      moved: (task) => Array.intersection(params.tags, task.info.tags),
      next: (current) => Array.difference(current, params.tags),
      report: (id, removed) => `Untagged ${id} from ${removed.join(", ")}`,
    }),
  ),
  Command.provide(TagLayer),
);
