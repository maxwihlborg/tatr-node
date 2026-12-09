import { Layer, Logger } from "effect";
import { RpcServer } from "effect/rpc";

import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter, Mint, Workspace } from "../services/index.ts";
import { LanguageServerRpcGroup, LanguageServerRpcHandlers } from "./rpc.ts";
import { layerLspRpcSerialization } from "./serialization.ts";

const LspLayer = RpcServer.layer(LanguageServerRpcGroup).pipe(
  Layer.provide(LanguageServerRpcHandlers),
  Layer.provide(Layer.mergeAll(Repos.layer, Workspace.layer, Mint.layer)),
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
  Layer.provide(RpcServer.layerProtocolStdio()),
  Layer.provide(layerLspRpcSerialization),
  Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true)),
);

export const run = Layer.launch(LspLayer);
