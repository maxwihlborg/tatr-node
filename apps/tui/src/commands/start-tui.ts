import { Effect, pipe } from "effect";
import { Command } from "effect/cli";

import { dirFlag } from "../common/flags.ts";
import { TatrDir } from "../services/index.ts";

export const tuiStart = pipe(
  Command.make("tatr-tui", { dir: dirFlag }),
  Command.withDescription("Browse the repo's tasks"),
  Command.withHandler(({ dir }) =>
    Effect.flatMap(
      Effect.promise(() => import("../tui/index.ts")),
      (tui) => Effect.provideService(tui.run, TatrDir, dir),
    ),
  ),
);
