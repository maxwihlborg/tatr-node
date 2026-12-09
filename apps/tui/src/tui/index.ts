import { OpenTuiHost } from "@effect/ui-opentui";
import { layerSerialization } from "@tatr-node/contract";
import { Effect, Layer } from "effect";
import { RpcClient } from "effect/rpc";

import { TatrClient, TatrService } from "../services/index.ts";
import { LoadPreview, TaskBrowser } from "./TaskBrowser.ts";

const TuiLayer = LoadPreview.layer.pipe(
  Layer.provideMerge(TatrService.layer),
  Layer.provide(TatrClient.layer),
  Layer.provide(RpcClient.layerProtocolSocket()),
  Layer.provide(layerSerialization),
  Layer.provide(TatrClient.layerSocket),
);

export const run = Effect.gen(function* () {
  const tatr = yield* TatrService;
  const config = yield* tatr.config;
  const segments = yield* tatr.segments;

  yield* OpenTuiHost.run(TaskBrowser, {
    segments,
    preview: config.preview,
    width: process.stdout.columns || 80,
  });
}).pipe(Effect.provide(TuiLayer));
