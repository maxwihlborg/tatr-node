import { layerSerialization, TatrRpcs } from "@tatr-node/contract";
import { Layer, Logger } from "effect";
import { RpcServer } from "effect/rpc";

import { AppService, ConfigService, FileUtils, Formatter, Mint } from "../services/index.ts";
import { RpcHandlers } from "./handlers.ts";

/** The protocol owns stdout, so the log goes to stderr. */
const RpcLayer = RpcServer.layer(TatrRpcs).pipe(
  Layer.provide(RpcHandlers(process.cwd())),
  Layer.provide(Layer.mergeAll(AppService.layer, Mint.layer)),
  Layer.provide(Formatter.layer),
  Layer.provide(ConfigService.layer),
  Layer.provide(FileUtils.layer),
  Layer.provide(RpcServer.layerProtocolStdio()),
  Layer.provide(layerSerialization),
  Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true)),
);

export const run = Layer.launch(RpcLayer);
