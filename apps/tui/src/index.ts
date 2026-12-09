import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, pipe, Effect } from "effect";
import { Command } from "effect/cli";

import { showHandshake, tuiStart } from "./commands/index.ts";

const cli = pipe(
  tuiStart, //
  Command.withSubcommands([showHandshake]),
);

function abort(message: string) {
  return Effect.flatMap(Console.error(message), () =>
    Effect.sync(() => {
      process.exitCode = 1;
    }),
  );
}

const program = pipe(
  Command.run(cli, { version: __VERSION__ }),
  Effect.catch((err) => {
    switch (err._tag) {
      case "TatrUnavailable":
      case "IncompatibleTatr":
      case "TuiConfigError":
        return abort(err.message);
      case "InvalidQuery":
        return abort(
          err.segment === undefined
            ? err.message
            : `The match of segment ${err.segment} does not parse\n\n${err.message}`,
        );
    }
    return Effect.die(err);
  }),
);

declare global {
  const __VERSION__: string;
}

NodeRuntime.runMain(Effect.provide(program, NodeServices.layer));
