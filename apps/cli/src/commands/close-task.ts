import { Console, Effect, Layer, pipe, Struct } from "effect";
import { Command } from "effect/cli";

import { askTask } from "../common/ask-task.ts";
import { idArgument } from "../common/flags.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter } from "../services/index.ts";

const CloseLayer = Repos.layer.pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

export const closeTask = pipe(
  Command.make("close", {
    id: idArgument,
  }),
  Command.withDescription("Mark a task as closed"),
  Command.withHandler(
    Effect.fnUntraced(function* ({ id: input }) {
      const repo = yield* (yield* Repos).here;
      const id = yield* askTask(repo, input);

      const task = yield* Repo.read(repo, id);

      if (task.info.closed) {
        return yield* Console.log(`Task ${id} is already closed`);
      }

      yield* Repo.updateInfo(
        repo,
        id,
        Struct.evolve({
          closed: () => true,
        }),
      );

      return yield* Console.log(`Closed ${id}`);
    }),
  ),
  Command.provide(CloseLayer),
);
