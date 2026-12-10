import { layerSerialization } from "@tatr-node/contract";
import { Console, Effect, Layer, pipe } from "effect";
import { Command } from "effect/cli";
import { RpcClient } from "effect/rpc";

import { dirFlag, tatrBinFlag } from "../common/flags.ts";
import { TatrBin, TatrClient, TatrDir } from "../services/index.ts";

const HandshakeLayer = TatrClient.layer.pipe(
  Layer.provide(RpcClient.layerProtocolSocket()),
  Layer.provide(layerSerialization),
  Layer.provide(TatrClient.layerSocket),
);

export const showHandshake = pipe(
  Command.make("handshake", { dir: dirFlag, tatrBin: tatrBinFlag }),
  Command.withDescription("Connect to tatr rpc and print what it answers the handshake with"),
  Command.withHandler(
    Effect.fnUntraced(function* () {
      const client = yield* TatrClient;

      yield* Console.log(yield* client.Handshake());
    }),
  ),
  Command.provide(HandshakeLayer),
  Command.provide(({ dir, tatrBin }) =>
    Layer.mergeAll(Layer.succeed(TatrDir, dir), Layer.succeed(TatrBin, tatrBin)),
  ),
);
