import { Console, Effect, Layer, Option, Stream, pipe } from "effect";
import { Command, Flag } from "effect/cli";

import { queryArgument, statusFlag } from "../common/flags.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter, Query } from "../services/index.ts";

const PruneLayer = Repos.layer.pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

export const pruneTasks = pipe(
  Command.make("prune", {
    query: queryArgument({ description: "Query DSL, which tasks to unlink" }),
    status: Flag.optional(
      statusFlag({ description: "Which tasks to unlink, by their 'closed' front matter" }),
    ),
  }),
  Command.withDescription("Unlink the task files matching a query or a --status, one is required"),
  Command.withHandler(
    Effect.fnUntraced(function* ({ query, status }) {
      if (Option.isNone(query) && Option.isNone(status)) {
        process.exitCode = 1;
        return yield* Console.log("Pass a query or a status, prune unlinks what they match");
      }

      const repo = yield* (yield* Repos).here;
      const wanted = Option.getOrElse(status, () => "open");

      let program = Repo.list(repo);

      if (wanted !== "all") {
        program = Stream.filter(program, (task) => task.info.closed === (wanted === "closed"));
      }

      if (Option.isSome(query)) {
        program = Stream.filter(program, Query.filter(yield* Query.compileQuery(query.value)));
      }

      const unlinked = yield* pipe(
        program,
        Stream.mapEffect((task) =>
          Effect.andThen(Repo.remove(repo, [task.id]), Console.log(`Unlinked ${task.id}`)),
        ),
        Stream.runCount,
      );

      if (unlinked === 0) {
        yield* Console.log("No task to prune");
      }
    }),
  ),
  Command.provide(PruneLayer),
);
