import { Console, Effect, Layer, pipe, Schema } from "effect";
import { Command } from "effect/cli";

import { Repos } from "../repo/repos.ts";
import { FileUtils, Formatter, TatrConfig } from "../services/index.ts";

const ConfigLayer = Repos.layer.pipe(
  Layer.provide(Layer.mergeAll(Formatter.layer, FileUtils.layer)),
);

class ConfigOutput extends Schema.Opaque<ConfigOutput>()(
  Schema.Struct({
    config: TatrConfig,
    root: Schema.String,
  }),
) {
  static encodeJson = Schema.encodeEffect(Schema.fromJsonString(this, { space: 2 }));
}

export const showConfig = pipe(
  Command.make("config"),
  Command.withDescription("Print the config of the enclosing repo as json, defaults filled in"),
  Command.withHandler(
    Effect.fnUntraced(function* () {
      const { context } = yield* (yield* Repos).here;

      yield* Console.log(
        yield* ConfigOutput.encodeJson({ config: context.config, root: context.taskDir }),
      );
    }),
  ),
  Command.provide(ConfigLayer),
);
