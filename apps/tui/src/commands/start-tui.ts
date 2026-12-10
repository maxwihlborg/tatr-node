import { Effect, Layer, pipe } from "effect";
import { Command } from "effect/cli";

import { dirFlag, tatrBinFlag } from "../common/flags.ts";
import { TatrBin, TatrDir } from "../services/index.ts";

export const tuiStart = pipe(
  Command.make("tatr-tui", { dir: dirFlag, tatrBin: tatrBinFlag }),
  Command.withDescription("Browse the repo's tasks"),
  Command.withHandler(() =>
    Effect.flatMap(
      Effect.promise(() => import("../tui/index.ts")),
      (tui) => tui.run,
    ),
  ),
  Command.provide(({ dir, tatrBin }) =>
    Layer.mergeAll(Layer.succeed(TatrDir, dir), Layer.succeed(TatrBin, tatrBin)),
  ),
);
