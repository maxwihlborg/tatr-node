import { contractVersion, isCompatible, TatrRpcs } from "@tatr-node/contract";
import { Context, Data, Effect, Layer, Option, PlatformError } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RpcClient } from "effect/rpc";
import { Socket } from "effect/socket";

import { fromChildProcess } from "../lib/child-process-socket.ts";

export class TatrUnavailable extends Data.TaggedError("TatrUnavailable")<{
  readonly cause: PlatformError.PlatformError;
}> {
  override get message() {
    return `Could not start 'tatr rpc', is tatr on $PATH?\n\n${this.cause.message}`;
  }
}

export class IncompatibleTatr extends Data.TaggedError("IncompatibleTatr")<{
  readonly cli: string;
  readonly contract: { readonly major: number; readonly minor: number };
}> {
  override get message() {
    const want = `${contractVersion.major}.${contractVersion.minor}`;
    const has = `${this.contract.major}.${this.contract.minor}`;
    return `tatr ${this.cli} speaks contract ${has}, this tui needs ${want}`;
  }
}

/**
 * A client for `tatr rpc` that has already shaken hands, so nothing using it
 * talks to a cli speaking a contract it does not understand.
 */
export class TatrClient extends Context.Service<TatrClient>()("@tatr/tui/TatrClient", {
  make: Effect.gen(function* () {
    const client = yield* RpcClient.make(TatrRpcs);
    const handshake = yield* client.Handshake();

    if (!isCompatible(handshake.contract, contractVersion)) {
      return yield* new IncompatibleTatr(handshake);
    }

    return client;
  }),
}) {
  static layer = Layer.effect(this, this.make);

  /** `tatr` from `$PATH`, started where the tui was so it answers for the same
   * repo. The process goes when the layer's scope does. */
  static layerSocket = Layer.effect(
    Socket.Socket,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const cwd = yield* TatrDir;
      const handle = yield* spawner
        .spawn(
          ChildProcess.make("tatr", ["rpc"], {
            cwd: Option.getOrUndefined(cwd),
            stdin: "pipe",
            stdout: "pipe",
            stderr: "inherit",
          }),
        )
        .pipe(Effect.mapError((cause) => new TatrUnavailable({ cause })));

      return fromChildProcess(handle);
    }),
  );
}

/** Where `tatr rpc` is started, so which repo it answers for: the tui's own
 * directory unless a command says otherwise. */
export const TatrDir = Context.Reference<Option.Option<string>>("@tatr/tui/TatrDir", {
  defaultValue: () => Option.none(),
});
