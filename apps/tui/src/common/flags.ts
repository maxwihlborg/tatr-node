import { Config } from "effect";
import { Flag } from "effect/cli";

/** Where `tatr rpc` is started, which decides the repo it answers for. */
export const dirFlag = Flag.Directory("dir", { mustExist: true }).pipe(
  Flag.withAlias("C"),
  Flag.withDescription("Run as if started in this directory, the current one when left out"),
  Flag.optional,
);

/** Which cli to start `rpc` from: a packaged tui names the one it was built
 * with, and a checkout can point at its own source. */
export const tatrBinFlag = Flag.String("tatr-bin").pipe(
  Flag.withAlias("b"),
  Flag.withDescription("The tatr executable to run, tatr from $PATH when left out"),
  Flag.withFallbackConfig(Config.withDefault(Config.String("TATR_BIN"), "tatr")),
);
