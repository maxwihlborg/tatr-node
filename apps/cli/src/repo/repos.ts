import { ConfigError, ConfigErrorReason, TaskChange } from "@tatr-node/contract";
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Result,
  Stream,
} from "effect";

import { CONFIG_NAME, TatrConfig, type TatrContext } from "../services/config-service.ts";
import { FileUtils } from "../services/file-utils.ts";
import { Formatter } from "../services/formatter.ts";
import { make, type Repo } from "./primitives.ts";

const TASK_EXT = ".md";

/**
 * How a front end gets the repo it answers for: the cli and `tatr rpc` from
 * where they run, the mcp server from each call's `cwd`, the lsp from each
 * document. Not cached, so a config edit is seen by the next call.
 */
export class Repos extends Context.Service<
  Repos,
  {
    readonly at: (dir: string) => Effect.Effect<Repo, ConfigError>;
    /** The repo the process stands in. */
    readonly here: Effect.Effect<Repo, ConfigError>;
  }
>()("@tatr/cli/Repos") {
  /** Repos of markdown files, one per task, named after its id. */
  static readonly layer = Layer.effect(
    this,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const fu = yield* FileUtils;
      const formatter = yield* Formatter;

      /**
       * The config governing `dir`: the nearest `tatr.config.yaml` at or
       * above it, with its task dir resolved against it and checked to be a
       * directory.
       */
      const contextAt = Effect.fnUntraced(function* (dir: string) {
        const configPath = yield* Effect.mapError(fu.findFile(CONFIG_NAME, { cwd: dir }), () => {
          return new ConfigError({
            reason: ConfigErrorReason.cases.NotFound.make({ name: CONFIG_NAME }),
          });
        });

        const config = yield* Effect.orDie(fs.readFileString(configPath)).pipe(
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

        const taskDir = path.resolve(path.dirname(configPath), config.taskDir);
        const isDir = yield* fs.stat(taskDir).pipe(
          Effect.map((info) => info.type === "Directory"),
          Effect.orElseSucceed(() => false),
        );

        if (!isDir) {
          return yield* new ConfigError({
            reason: ConfigErrorReason.cases.TaskDirNotFound.make({ path: taskDir }),
          });
        }

        return { configPath, config, taskDir } satisfies TatrContext;
      });

      function fromContext(context: TatrContext): Repo {
        const { taskDir } = context;

        const fileOf = (id: string) => path.format({ dir: taskDir, name: id, ext: TASK_EXT });

        const idOf = (file: string): Option.Option<string> =>
          path.dirname(file) === taskDir && path.extname(file) === TASK_EXT
            ? Option.some(path.basename(file, TASK_EXT))
            : Option.none();

        return make({
          context,
          ids: fu.glob(`*${TASK_EXT}`, { cwd: taskDir, absolute: true }).pipe(
            Stream.map((file) => path.basename(file, TASK_EXT)),
            Stream.mapError((cause) =>
              PlatformError.systemError({
                _tag: "Unknown",
                module: "Repo",
                method: "ids",
                pathOrDescriptor: taskDir,
                cause,
              }),
            ),
          ),
          read: (id) => fs.stream(fileOf(id)),
          write: (id, text) => fs.writeFileString(fileOf(id), text),
          exists: (id) => fs.exists(fileOf(id)),
          remove: (id) => fs.remove(fileOf(id)),
          stat: (id) => {
            return Effect.map(fs.stat(fileOf(id)), ({ mtime, atime, birthtime, size }) => ({
              mtime,
              atime,
              birthtime,
              size,
            }));
          },
          // Watch events name the file relative to the watched directory.
          watch: fs.watch(taskDir).pipe(
            Stream.filterMap((event) =>
              Result.fromOption(
                Option.map(idOf(path.resolve(taskDir, event.path)), (id) =>
                  TaskChange.make({ id, kind: event._tag === "Remove" ? "removed" : "changed" }),
                ),
                () => event,
              ),
            ),
          ),
          format: (id, text) => formatter.format(context, fileOf(id), text),
          formatStored: (ids) => formatter.formatFiles(context, ids.map(fileOf)),
          locate: (id) => Option.some(fileOf(id)),
          idOf,
          describe: fileOf,
        });
      }

      const at = (dir: string) => Effect.map(contextAt(dir), fromContext);

      return Repos.of({
        here: Effect.suspend(() => at(process.cwd())),
        at,
      });
    }),
  );

  /** The same repo whatever the directory, for tests. */
  static readonly layerOf = (repo: Repo) => {
    return Layer.succeed(
      this,
      Repos.of({
        here: Effect.succeed(repo),
        at: () => Effect.succeed(repo),
      }),
    );
  };
}
