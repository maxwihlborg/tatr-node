import { Console, Effect, Path, Schema, pipe } from "effect";
import { Command, Prompt } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** The apps the publish workflow stages, relative to the repo root. */
const PUBLISHED = ["apps/cli", "apps/tui"];

/** What `npm stage list --json` answers with, per npm's own `logStageItem`. */
class StageItem extends Schema.Opaque<StageItem>()(
  Schema.Struct({
    id: Schema.String,
    packageName: Schema.String,
    version: Schema.String,
    tag: Schema.String,
    status: Schema.optionalKey(Schema.String),
  }),
) {
  static decodeJsonArray = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(this)));
}

export const approve = pipe(
  Command.make("approve"),
  Command.withDescription("Approve versions the publish workflow staged on npm"),
  Command.withHandler(
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const path = yield* Path.Path;
      const root = path.resolve(import.meta.dirname, "../../../..");

      // npm run from the repo root dies on the root manifest's `devEngines`,
      // so it runs from each published app, and the lists are merged by id in
      // case npm answers for the whole account rather than the one package.
      const lists = yield* Effect.forEach(PUBLISHED, (app) =>
        Effect.flatMap(
          spawner.string(
            ChildProcess.make("npm", ["stage", "list", "--json"], {
              cwd: path.join(root, app),
            }),
          ),
          StageItem.decodeJsonArray,
        ).pipe(Effect.map((items) => items.map((item) => ({ item, app })))),
      );
      const staged = [...new Map(lists.flat().map((one) => [one.item.id, one])).values()];

      if (staged.length === 0) {
        return yield* Console.log("Nothing staged.");
      }

      const chosen =
        staged.length === 1
          ? staged
          : yield* Prompt.run(
              Prompt.MultiSelect({
                message: "Which staged versions?",
                choices: staged.map((one) => ({
                  title: `${one.item.packageName}@${one.item.version}`,
                  description: [one.item.tag, one.item.status].filter(Boolean).join(", "),
                  value: one,
                })),
              }),
            );

      // A one time password goes stale in seconds, so each approval asks again,
      // with the last one filled in for when it is still good.
      let last: string | undefined;

      for (const { item, app } of chosen) {
        const otp = yield* Prompt.run(
          Prompt.String({
            message: `One time password to approve ${item.packageName}@${item.version}`,
            default: last,
            validate: (value) =>
              /^\d{6}$/.test(value.trim())
                ? Effect.succeed(value.trim())
                : Effect.fail("Six digits"),
          }),
        );
        last = otp;

        const exitCode = yield* spawner.exitCode(
          ChildProcess.make("npm", ["stage", "approve", item.id, "--otp", otp], {
            cwd: path.join(root, app),
            stdin: "inherit",
            stdout: "inherit",
            stderr: "inherit",
          }),
        );

        if (exitCode !== 0) {
          process.exitCode = 1;
          return;
        }
      }
    }),
  ),
);
