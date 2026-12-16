import { createRequire } from "node:module";

import { ConfigError, ConfigErrorReason } from "@tatr-node/contract";
import { Context, Effect, FileSystem, Layer, Option, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { unreachable } from "../lib/functions.ts";
import type { TatrContext } from "./config-service.ts";

/** The two calls made of it, rather than prettier's own types: it is the
 * formatted repo's dependency and not one of ours to import from. */
interface Prettier {
  resolveConfig(file: string): Promise<Record<string, unknown> | null>;
  format(source: string, options: Record<string, unknown>): Promise<string>;
}

export class Formatter extends Context.Service<Formatter>()("@tatr/cli/Formatter", {
  make: Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;

    /** From the repo rather than from this bundle, which is what
     * `import.meta.resolve` would do — it takes no parent to resolve against. */
    function requireFrom(context: TatrContext) {
      return Effect.try(() => createRequire(context.configPath));
    }

    function oxfmtCli(context: TatrContext) {
      return Effect.flatMap(requireFrom(context), (require) =>
        Effect.try(() => path.join(path.dirname(require.resolve("oxfmt")), "cli.js")),
      );
    }

    /** Through `package.json`: the dprint package declares no `main` and no
     * `exports`, only a `bin`, so resolving it by name throws. */
    function dprintCli(context: TatrContext) {
      return Effect.flatMap(requireFrom(context), (require) =>
        Effect.try(() =>
          path.join(path.dirname(require.resolve("dprint/package.json")), "bin.cjs"),
        ),
      );
    }

    function invalid(context: TatrContext, cause: string) {
      return new ConfigError({
        reason: ConfigErrorReason.cases.Invalid.make({
          path: context.configPath,
          cause: `formatter: ${cause}`,
        }),
      });
    }

    /**
     * Through the cli rather than the js api: only the cli resolves the repo's
     * own config, and it resolves it by walking up from the file it is told
     * about, so a task is formatted the way its own repo formats tasks. Given
     * no text it is run over files named in `args`, which it rewrites.
     */
    const runCli = Effect.fnUntraced(function* (
      context: TatrContext,
      name: string,
      script: string,
      args: ReadonlyArray<string>,
      cwd: string,
      text: Option.Option<string>,
    ) {
      const handle = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [script, ...args], {
          stdin: Option.match(text, {
            onNone: () => Stream.empty,
            onSome: (text) => Stream.make(new TextEncoder().encode(text)),
          }),
          stdout: "pipe",
          stderr: "pipe",
          cwd,
        }),
      );

      // before the exit code, or a task long enough to fill the pipe buffer
      // would wedge the child waiting for someone to read it
      const formatted = yield* Stream.mkString(Stream.decodeText(handle.stdout));
      const exitCode = yield* handle.exitCode;

      if (exitCode !== 0) {
        const stderr = yield* Stream.mkString(Stream.decodeText(handle.stderr));
        return yield* invalid(context, `${name} exited ${exitCode}\n\n${stderr.trim()}`);
      }

      return formatted;
    });

    /**
     * Prettier needs no subprocess: `resolveConfig` does the walk up from the
     * file that oxfmt only does from its cli, so the whole thing is two calls
     * against the repo's own copy.
     */
    const runPrettier = Effect.fnUntraced(function* (
      context: TatrContext,
      file: string,
      text: string,
    ) {
      const require = yield* requireFrom(context);
      const prettier = yield* Effect.try(() => require("prettier") as Prettier);

      return yield* Effect.tryPromise(async () => {
        const config = await prettier.resolveConfig(file);

        return prettier.format(text, { ...config, filepath: file });
      });
    });

    function run(
      context: TatrContext,
      formatter: "oxfmt" | "prettier" | "dprint",
      file: string,
      text: string,
    ) {
      switch (formatter) {
        case "oxfmt": {
          return Effect.scoped(
            Effect.flatMap(oxfmtCli(context), (cli) =>
              runCli(
                context,
                formatter,
                cli,
                ["--stdin-filepath", file],
                path.dirname(file),
                Option.some(text),
              ),
            ),
          );
        }
        case "dprint": {
          // the name, not the path: a path is canonicalized against disk, and
          // the task has not been written yet
          return Effect.scoped(
            Effect.flatMap(dprintCli(context), (cli) =>
              runCli(
                context,
                formatter,
                cli,
                ["fmt", "--stdin", path.basename(file)],
                path.dirname(file),
                Option.some(text),
              ),
            ),
          );
        }
        case "prettier": {
          return runPrettier(context, file, text);
        }
        default: {
          return unreachable(formatter);
        }
      }
    }

    /** Files already written, rewritten in place: one process for all of them,
     * where `run` takes one per text. */
    function runFiles(
      context: TatrContext,
      formatter: "oxfmt" | "prettier" | "dprint",
      files: ReadonlyArray<string>,
    ) {
      const cwd = path.dirname(context.configPath);

      switch (formatter) {
        case "oxfmt": {
          return Effect.scoped(
            Effect.flatMap(oxfmtCli(context), (cli) =>
              runCli(context, formatter, cli, files, cwd, Option.none()),
            ),
          );
        }
        case "dprint": {
          return Effect.scoped(
            Effect.flatMap(dprintCli(context), (cli) =>
              runCli(context, formatter, cli, ["fmt", ...files], cwd, Option.none()),
            ),
          );
        }
        case "prettier": {
          return Effect.forEach(
            files,
            (file) =>
              fs
                .readFileString(file)
                .pipe(
                  Effect.flatMap((text) => runPrettier(context, file, text)),
                  Effect.flatMap((formatted) => fs.writeFileString(file, formatted)),
                ),
            { concurrency: 4, discard: true },
          );
        }
        default: {
          return unreachable(formatter);
        }
      }
    }

    function format(context: TatrContext, file: string, text: string) {
      return Option.match(context.config.formatter, {
        onNone: () => Effect.succeed(text),
        onSome: (formatter) =>
          run(context, formatter, file, text).pipe(
            Effect.catchTag("PlatformError", (err) => invalid(context, err.message)),
            Effect.catchTag("UnknownError", (err) => invalid(context, `${err.cause}`)),
          ),
      });
    }

    function formatFiles(context: TatrContext, files: ReadonlyArray<string>) {
      return Option.match(context.config.formatter, {
        onNone: () => Effect.void,
        onSome: (formatter) =>
          files.length === 0
            ? Effect.void
            : runFiles(context, formatter, files).pipe(
                Effect.asVoid,
                Effect.catchTag("PlatformError", (err) => invalid(context, err.message)),
                Effect.catchTag("UnknownError", (err) => invalid(context, `${err.cause}`)),
              ),
      });
    }

    return { format, formatFiles };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
