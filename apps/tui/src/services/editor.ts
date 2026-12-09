import { Config, Context, Data, Effect, Layer, Option } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export class EditorError extends Data.TaggedError("EditorError")<{
  readonly editor: Option.Option<string>;
  readonly exitCode: number;
}> {
  override get message() {
    return Option.match(this.editor, {
      onNone: () => "No editor to open with, set $VISUAL or $EDITOR",
      onSome: (editor) => `${editor} exited with ${this.exitCode}`,
    });
  }
}

const editorCommand = Config.NonEmptyString("VISUAL").pipe(
  Config.orElse(() => Config.NonEmptyString("EDITOR")),
  Config.option,
);

export class Editor extends Context.Service<Editor>()("@tatr/tui/Editor", {
  make: Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const open = Effect.fnUntraced(function* (file: string) {
      const editor = yield* Effect.orDie(editorCommand);

      if (Option.isNone(editor)) {
        return yield* new EditorError({ editor, exitCode: 1 });
      }

      // `$EDITOR` is a command line rather than a program, so `code -w` needs
      // a shell to split it; the file goes in as `$1` so it needs no quoting.
      const exitCode = yield* Effect.orDie(
        spawner.exitCode(
          ChildProcess.make("sh", ["-c", `${editor.value} "$1"`, "sh", file], {
            stdin: "inherit",
            stdout: "inherit",
            stderr: "inherit",
          }),
        ),
      );

      if (exitCode !== 0) {
        return yield* new EditorError({ editor, exitCode });
      }
    });

    return { open };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
