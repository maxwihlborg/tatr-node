import { ConfigError, ConfigErrorReason, TaskTag } from "@tatr-node/contract";
import {
  Context,
  Path,
  Effect,
  Layer,
  FileSystem,
  pipe,
  Schema,
  SchemaGetter,
  Option,
} from "effect";

import { AutoTags } from "../lib/auto-tags.ts";
import { Markers } from "../lib/marker.ts";
import { fromCommaSeparated, fromYamlString, omitDefault } from "../lib/schema.ts";
import { FileUtils } from "./file-utils.ts";

export const CONFIG_NAME = "tatr.config.yaml";

const TASK_EXT = ".md";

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

export class ConfigService extends Context.Service<ConfigService>()("@tatr/cli/ConfigService", {
  make: Effect.gen(function* () {
    const path = yield* Path.Path;
    const fu = yield* FileUtils;
    const fs = yield* FileSystem.FileSystem;

    function findConfigPathFrom(rootUri?: string) {
      return Effect.mapError(
        fu.findFile(CONFIG_NAME, { cwd: rootUri }),
        () =>
          new ConfigError({ reason: ConfigErrorReason.cases.NotFound.make({ name: CONFIG_NAME }) }),
      );
    }

    function readConfigFrom(configPath: string) {
      return Effect.orDie(fs.readFileString(configPath)).pipe(
        Effect.flatMap(TatrConfig.decodeYaml),
        Effect.mapError((cause) => {
          return new ConfigError({
            reason: ConfigErrorReason.cases.Invalid.make({
              path: configPath,
              cause: cause.message,
            }),
          });
        }),
      );
    }

    function getTaskDirFrom(configPath: string, config: TatrConfig) {
      return pipe(
        Effect.succeed(path.resolve(path.dirname(configPath), config.taskDir)),
        Effect.tap((dirPath) =>
          Effect.when(
            Effect.fail(
              new ConfigError({
                reason: ConfigErrorReason.cases.TaskDirNotFound.make({ path: dirPath }),
              }),
            ),
            fs.stat(dirPath).pipe(
              Effect.map((n) => n.type !== "Directory"),
              Effect.orElseSucceed(() => true),
            ),
          ),
        ),
      );
    }

    function getContextFrom(
      configPath: string,
      config: TatrConfig,
    ): Effect.Effect<TatrContext, ConfigError> {
      return Effect.map(getTaskDirFrom(configPath, config), (taskDir) => ({
        configPath,
        config,
        taskDir,
      }));
    }

    const findConfigPath = yield* Effect.cached(findConfigPathFrom());
    const getConfig = yield* Effect.cached(Effect.flatMap(findConfigPath, readConfigFrom));
    const getContext = yield* pipe(
      Effect.all([findConfigPath, getConfig]),
      Effect.flatMap(([configPath, config]) => getContextFrom(configPath, config)),
      Effect.cached,
    );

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
          Effect.mapError(
            (cause) =>
              new ConfigError({
                reason: ConfigErrorReason.cases.Unwritable.make({
                  path: configPath,
                  cause: cause.message,
                }),
              }),
          ),
        ),
      );

      return { configPath, taskDir };
    });

    function getConfigFromRootUri(rootUri: string) {
      return Effect.flatMap(findConfigPathFrom(rootUri), readConfigFrom);
    }

    function getContextFromRootUri(rootUri: string) {
      return Effect.Do.pipe(
        Effect.bind("configPath", () => findConfigPathFrom(rootUri)),
        Effect.bind("config", ({ configPath }) => readConfigFrom(configPath)),
        Effect.flatMap(({ configPath, config }) => getContextFrom(configPath, config)),
      );
    }

    function getTaskDirFromRootUri(rootUri: string) {
      return Effect.map(getContextFromRootUri(rootUri), (context) => context.taskDir);
    }

    function taskFilePathIn(dir: string, id: string) {
      return path.format({ dir, name: id, ext: TASK_EXT });
    }

    function getTaskFilePath(id: string) {
      return Effect.map(getContext, (context) => taskFilePathIn(context.taskDir, id));
    }

    function getTaskFilePathFromRootUri(rootUri: string, id: string) {
      return Effect.map(getTaskDirFromRootUri(rootUri), (dir) => taskFilePathIn(dir, id));
    }

    function taskIdOf(file: string) {
      return path.basename(file, TASK_EXT);
    }

    function taskIdOfFileIn(taskDir: string, file: string): Option.Option<string> {
      if (path.dirname(file) === taskDir && path.extname(file) === TASK_EXT) {
        return Option.some(taskIdOf(file));
      }
      return Option.none();
    }

    function getRootDirFromRootUri(rootUri: string) {
      return Effect.map(findConfigPathFrom(rootUri), path.dirname);
    }

    const globPattern = `*${TASK_EXT}`;

    return {
      getRootDirFromRootUri,
      getConfigFromRootUri,
      getContextFromRootUri,
      getTaskDirFromRootUri,
      taskFilePathIn,
      getTaskFilePath,
      getTaskFilePathFromRootUri,
      globPattern,
      taskIdOf,
      taskIdOfFileIn,
      findConfigPath,
      getContext,
      getConfig,
      initConfig,
    };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
