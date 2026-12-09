import { Flag } from "effect/cli";

/** Where `tatr rpc` is started, which decides the repo it answers for. */
export const dirFlag = Flag.Directory("dir", { mustExist: true }).pipe(
  Flag.withAlias("C"),
  Flag.withDescription("Run as if started in this directory, the current one when left out"),
  Flag.optional,
);
