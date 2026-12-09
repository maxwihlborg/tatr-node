import { OpenTuiHost } from "@effect/ui-opentui";
import { layerSerialization } from "@tatr-node/contract";
import { Effect, Layer } from "effect";
import { RpcClient } from "effect/rpc";
import { Renderer } from "effect/ui";

import { viewsOf } from "../schema.ts";
import { Editor, TatrClient, TatrService, Terminal } from "../services/index.ts";
import {
  ApplyChange,
  CreateTask,
  EditTask,
  LoadPreview,
  LoadView,
  RemoveTasks,
  TaskBrowser,
} from "./task-browser/index.ts";

const TuiLayer = Layer.mergeAll(
  LoadPreview.layer,
  LoadView.layer,
  CreateTask.layer,
  EditTask.layer,
  RemoveTasks.layer,
  ApplyChange.layer,
).pipe(
  Layer.provideMerge(Layer.mergeAll(TatrService.layer, Terminal.layer, Editor.layer)),
  Layer.provide(TatrClient.layer),
  Layer.provide(RpcClient.layerProtocolSocket()),
  Layer.provide(layerSerialization),
  Layer.provide(TatrClient.layerSocket),
);

/** `OpenTuiHost.run`, on a renderer `Terminal` owns so it can be suspended. */
export const run = Effect.gen(function* () {
  const tatr = yield* TatrService;
  const terminal = yield* Terminal;
  const config = yield* tatr.config;

  yield* Renderer.mount(
    TaskBrowser,
    { views: viewsOf(config), preview: config.preview, width: terminal.renderer.width || 80 },
    terminal.renderer.root,
  ).pipe(Effect.provide(OpenTuiHost.layerFromRenderer(terminal.renderer)));

  yield* terminal.destroyed;
}).pipe(Effect.scoped, Effect.provide(TuiLayer));
