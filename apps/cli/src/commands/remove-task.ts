import { Console, Effect, Layer, pipe } from "effect";
import { Command } from "effect/cli";

import { askTask } from "../common/ask-task.ts";
import { idArgument } from "../common/flags.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter } from "../services/index.ts";

const RemoveLayer = Repos.layer.pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

export const removeTask = pipe(
  Command.make("rm", {
    id: idArgument,
  }),
  Command.withDescription("Unlink one task by its id"),
  Command.withHandler(
    Effect.fnUntraced(function* ({ id: input }) {
      const repo = yield* (yield* Repos).here;
      const id = yield* askTask(repo, input);

      const task = yield* Repo.readTask(repo, id);

      yield* Repo.remove(repo, [id]);

      return yield* Console.log(`Removed ${task.id}: ${task.info.title}`);
    }),
  ),
  Command.provide(RemoveLayer),
);
