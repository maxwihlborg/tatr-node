import { Effect, pipe } from "effect";
import { Command } from "effect/cli";

export const rpcStart = pipe(
  Command.make("rpc"),
  Command.withDescription("Start the rpc server for front ends such as the tui"),
  Command.withHandler(() =>
    Effect.flatMap(
      Effect.promise(() => import("../rpc/index.ts")),
      (rpc) => rpc.run,
    ),
  ),
);
