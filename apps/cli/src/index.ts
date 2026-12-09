import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, pipe } from "effect";
import { Command } from "effect/cli";

import {
  closeTask,
  initConfig,
  listTasks,
  lspStart,
  mcpStart,
  mintId,
  newTask,
  openTask,
  pruneTasks,
  removeTask,
  rpcStart,
  showConfig,
  showTask,
  tagTasks,
  untagTasks,
} from "./commands/index.ts";

const cli = pipe(
  Command.make("tatr"), //
  Command.withSubcommands([
    closeTask,
    initConfig,
    listTasks,
    lspStart,
    mcpStart,
    mintId,
    newTask,
    openTask,
    pruneTasks,
    removeTask,
    rpcStart,
    showConfig,
    showTask,
    tagTasks,
    untagTasks,
  ]),
);

function abort(message: string) {
  return Effect.flatMap(Console.error(message), () =>
    Effect.sync(() => {
      process.exitCode = 1;
    }),
  );
}

const main = pipe(
  Command.run(cli, { version: __VERSION__ }),
  Effect.catch((err) => {
    switch (err._tag) {
      case "CompileError":
      case "ConfigError":
      case "EditorError":
      case "TaskIdError":
      case "TaskParseError":
      case "TaskWriteError": {
        return abort(err.message);
      }
      case "TaskAlreadyExistError": {
        return abort(`A task with id ${err.id} already exists`);
      }
      case "TaskError": {
        return abort(`Could not read ${err.file}`);
      }
      // A prompt dismissed with ctrl-c: nothing to say, nothing was done
      case "QuitError": {
        return abort("");
      }
    }

    return Effect.die(err);
  }),
  Effect.provide(NodeServices.layer),
);

declare global {
  const __VERSION__: string;
}

NodeRuntime.runMain(main);
