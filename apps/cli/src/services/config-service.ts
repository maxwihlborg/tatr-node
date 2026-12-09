import { ConfigError, ConfigErrorReason, TaskTag } from "@tatr-node/contract";
import { Context, Path, Effect, Layer, FileSystem, Schema, SchemaGetter, Option } from "effect";

import { AutoTags } from "../lib/auto-tags.ts";
import { Markers } from "../lib/marker.ts";
import { fromCommaSeparated, fromYamlString, omitDefault } from "../lib/schema.ts";
import { FileUtils } from "./file-utils.ts";

export const CONFIG_NAME = "tatr.config.yaml";

export const DEFAULT_ORDER = ["-priority", "title"];

export const DEFAULT_MARKERS: Record<string, ReadonlyArray<string>> = {
  TODO: [],
  FIXME: ["bug"],
  FEAT: ["feature"],
};

const MarkersFromRecord = Schema.Record(Schema.String, fromCommaSeparated(TaskTag)).pipe(
  Schema.decodeTo(Schema.instanceOf(Markers), {
    decode: SchemaGetter.transform((words) => new Markers(words)),
    encode: SchemaGetter.transform((markers: Markers) => markers.words),
  }),
);

const AutoTagsFromRecord = Schema.Record(Schema.String, fromCommaSeparated(TaskTag)).pipe(
  Schema.decodeTo(Schema.instanceOf(AutoTags), {
    decode: SchemaGetter.transform((rules) => new AutoTags(rules)),
    encode: SchemaGetter.transform((autoTags: AutoTags) => autoTags.rules),
  }),
);

/** Keys outside the schema are kept rather than dropped: they are sections for
 * front ends such as the tui, which `tatr rpc` hands over as they are. */
export class TatrConfig extends Schema.Opaque<TatrConfig>()(
  Schema.StructWithRest(
    Schema.Struct({
      taskDir: Schema.String,
      formatter: Schema.OptionFromOptionalKey(Schema.Literals(["oxfmt", "prettier", "dprint"])),
      order: fromCommaSeparated(Schema.Trim).pipe(
        Schema.withDecodingDefault(Effect.succeed(DEFAULT_ORDER)),
      ),
      markers: MarkersFromRecord.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_MARKERS))),
      autoTags: AutoTagsFromRecord.pipe(
        omitDefault((autoTags: AutoTags) => autoTags.isEmpty),
        Schema.withDecodingDefault(Effect.succeed({})),
      ),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
) {
  static decodeYaml = Schema.decodeEffect(fromYamlString(this));
  static encodeYaml = Schema.encodeEffect(fromYamlString(this));
}

export interface TatrContext {
  readonly configPath: string;
  readonly config: TatrConfig;
  readonly taskDir: string;
}

/** Writing a config for a repo that has none: `tatr init`. Reading one is
 * `Repos`, which every front end gets its repo through. */
export class ConfigService extends Context.Service<ConfigService>()("@tatr/cli/ConfigService", {
  make: Effect.gen(function* () {
    const path = yield* Path.Path;
    const fu = yield* FileUtils;
    const fs = yield* FileSystem.FileSystem;

    const initConfig = Effect.fnUntraced(function* (options: { taskDir: string; force: boolean }) {
      const root = yield* Effect.orElseSucceed(
        Effect.map(fu.findDir(".git"), (gitDir) => path.dirname(gitDir)),
        () => process.cwd(),
      );

      const configPath = path.join(root, CONFIG_NAME);

      yield* Effect.when(
        Effect.fail(
          new ConfigError({
            reason: ConfigErrorReason.cases.AlreadyExist.make({ path: configPath }),
          }),
        ),
        options.force ? Effect.succeed(false) : fs.exists(configPath),
      );

      const taskDir = path.resolve(root, options.taskDir);

      yield* fs.makeDirectory(taskDir, { recursive: true });
      yield* fs.writeFileString(
        configPath,
        yield* TatrConfig.encodeYaml({
          taskDir: options.taskDir,
          formatter: Option.none(),
          order: DEFAULT_ORDER,
          markers: new Markers(DEFAULT_MARKERS),
          autoTags: new AutoTags({}),
        }).pipe(
          Effect.mapError((cause) => {
            return new ConfigError({
              reason: ConfigErrorReason.cases.Unwritable.make({
                path: configPath,
                cause: cause.message,
              }),
            });
          }),
        ),
      );

      return { configPath, taskDir };
    });

    return { initConfig };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
