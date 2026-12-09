import { Effect, Layer, pipe } from "effect";
import { Command } from "effect/cli";

import { askTask } from "../common/ask-task.ts";
import { idArgument } from "../common/flags.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import { Editor, FileUtils, Formatter } from "../services/index.ts";

const OpenLayer = Layer.mergeAll(Repos.layer, Editor.layer).pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

export const openTask = pipe(
  Command.make("open", {
    id: idArgument,
  }),
  Command.withDescription("Open a task in $VISUAL or $EDITOR"),
  Command.withHandler(
    Effect.fnUntraced(function* ({ id: input }) {
      const repo = yield* (yield* Repos).here;
      const editor = yield* Editor;

      const id = yield* askTask(repo, input);

      yield* editor.open(yield* Repo.file(repo, id));
    }),
  ),
  Command.provide(OpenLayer),
);
