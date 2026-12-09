import { Layer, Logger } from "effect";
import { RpcServer } from "effect/rpc";

import { AppService, ConfigService, FileUtils, Formatter, Mint } from "../services/index.ts";
import { LanguageServerRpcGroup, LanguageServerRpcHandlers } from "./rpc.ts";
import { layerLspRpcSerialization } from "./serialization.ts";

const LspLayer = RpcServer.layer(LanguageServerRpcGroup).pipe(
  Layer.provide(LanguageServerRpcHandlers),
  Layer.provide(Mint.layer),
  Layer.provide(AppService.layer),
  Layer.provide(Formatter.layer),
  Layer.provide(ConfigService.layer),
  Layer.provide(FileUtils.layer),
  Layer.provide(RpcServer.layerProtocolStdio()),
  Layer.provide(layerLspRpcSerialization),
  Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true)),
);

export const run = Layer.launch(LspLayer);
