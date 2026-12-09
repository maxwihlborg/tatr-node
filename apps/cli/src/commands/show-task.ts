import { Console, Effect, Layer, pipe } from "effect";
import { Command } from "effect/cli";

import { askTask } from "../common/ask-task.ts";
import { formatFlag, idArgument } from "../common/flags.ts";
import { unreachable } from "../lib/functions.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter, Printer } from "../services/index.ts";

const ShowLayer = Layer.mergeAll(Repos.layer, Printer.layer).pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

export const showTask = pipe(
  Command.make("show", {
    id: idArgument,
    format: formatFlag({ values: ["body", "json", "agent", "filepath"] }),
  }),
  Command.withDescription("Print the body of a task, front matter stripped"),
  Command.withHandler(
    Effect.fnUntraced(function* ({ id: input, format }) {
      const repo = yield* (yield* Repos).here;
      const printer = yield* Printer;

      const id = yield* askTask(repo, input);
      const file = yield* Repo.file(repo, id);

      // Before the parse: where a task lives is answerable even when what it
      // holds is not, and that is the answer an editor jumping to it wants.
      if (format === "filepath") {
        return yield* Console.log(file);
      }

      const task = yield* Repo.read(repo, id);

      switch (format) {
        case "body": {
          return yield* Console.log(task.body.trim());
        }
        case "json": {
          return yield* Console.log(
            JSON.stringify({ id: task.id, file, info: task.info, body: task.body }),
          );
        }
        case "agent": {
          return yield* Console.log(printer.agentTask(task, file));
        }
        default: {
          unreachable(format);
        }
      }
    }),
  ),
  Command.provide(ShowLayer),
);
