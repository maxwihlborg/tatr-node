import { OpenTui } from "@effect/ui-opentui";
import { Segments, TaskDetail } from "@tatr-node/contract";
import { Effect, FileSystem, Option, Schema } from "effect";
import { Command, Component, Renderer, UiSchema } from "effect/ui";

import { PreviewPlacement } from "../../schema.ts";
import { Editor, TatrService, Terminal } from "../../services/index.ts";
import { registerCodeStyles } from "../theme.ts";
import { scrollMargin } from "./layout.ts";

/** What the last action did or why it failed, shown in the footer. */
export const Notice = Schema.Struct({ text: Schema.String, error: Schema.Boolean });

export const TaskBrowserMessage = UiSchema.TaggedEnum({
  Clicked: { id: Schema.String },
  Moved: {
    to: Schema.Literals(["next", "previous", "first", "last", "nextSegment", "previousSegment"]),
  },
  PressedOpen: {},
  PressedBack: {},
  Escaped: {},
  Resized: { width: Schema.Number },
  Placed: { at: PreviewPlacement },
  ScrolledPreview: { by: Schema.Number },
  RequestedQuit: {},
  LoadedPreview: { detail: TaskDetail },
  PreviewFailed: { id: Schema.String, message: Schema.String },
  RequestedCreate: {},
  RequestedEdit: {},
  Saved: { id: Schema.String, segments: Segments },
  SaveCancelled: {},
  Failed: { message: Schema.String },
  ToggledVisual: {},
  SelectedSegment: {},
  ToggledMark: {},
  RequestedDelete: {},
  Removed: { removed: Schema.Array(Schema.String), segments: Segments },
  OpenedCommandLine: { text: Schema.String },
  RanCommand: { line: Schema.String },
  Applied: { segments: Segments, done: Schema.String },
});

export const Viewport = OpenTui.ref("TaskBrowser.viewport", "scrollbox");
export const Preview = OpenTui.ref("TaskBrowser.preview", "scrollbox");
export const PreviewMarkdown = OpenTui.ref("TaskBrowser.previewMarkdown", "markdown");
export const Selected = OpenTui.ref("TaskBrowser.selected", "box");

/** Colours code in the preview, once the markdown it lives in has rendered. */
export const StyleCode = Command.make("TaskBrowser/StyleCode", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const markdown = yield* refs.lookup(PreviewMarkdown);

    if (Option.isSome(markdown)) {
      registerCodeStyles(markdown.value.syntaxStyle);
    }

    return Component.noop;
  }),
);

/** Keeps the cursor's row `scrollMargin` rows inside the list, after the render
 * that moved it has committed. OpenTUI does the arithmetic, and again once the
 * next layout lands. */
export const Reveal = Command.make("TaskBrowser/Reveal", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const viewport = yield* refs.lookup(Viewport);
    const selected = yield* refs.lookup(Selected);

    if (Option.isSome(viewport) && Option.isSome(selected)) {
      viewport.value.scrollChildIntoView(selected.value, { align: "nearest", inset: scrollMargin });
    }

    return Component.noop;
  }),
);

/** The body of a task, for the preview. A newer selection interrupts a load
 * still running for an older one. */
export class LoadPreview extends Command.Service<LoadPreview>()("TaskBrowser/LoadPreview", {
  args: { id: Schema.String },
  success: TaskBrowserMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ id }) =>
        tatr.get(id).pipe(
          Effect.map((detail) => TaskBrowserMessage.LoadedPreview({ detail })),
          Effect.catchTags({
            TaskNotFound: (err) =>
              Effect.succeed(TaskBrowserMessage.PreviewFailed({ id, message: err.message })),
            TaskParseError: (err) =>
              Effect.succeed(TaskBrowserMessage.PreviewFailed({ id, message: err.message })),
          }),
          Effect.orDie,
        );
    }),
  );
}

const failed = (err: { readonly message: string }) =>
  Effect.succeed(TaskBrowserMessage.Failed({ message: err.message }));

const draftTemplate = "---\ntitle:\npriority: 50\ntags:\n---\n";

/**
 * A new task written in `$EDITOR`: a draft in a temporary file, which the cli
 * mints an id for and saves once the editor exits. A draft left as it was is
 * nothing asked for.
 */
export class CreateTask extends Command.Service<CreateTask>()("TaskBrowser/CreateTask", {
  success: TaskBrowserMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;
      const terminal = yield* Terminal;
      const editor = yield* Editor;
      const fs = yield* FileSystem.FileSystem;

      return () =>
        Effect.gen(function* () {
          const file = yield* fs.makeTempFileScoped({ prefix: "tatr-", suffix: ".md" });
          yield* fs.writeFileString(file, draftTemplate);
          yield* terminal.suspended(editor.open(file));

          const text = yield* fs.readFileString(file);

          if (text.trim() === draftTemplate.trim()) {
            return TaskBrowserMessage.SaveCancelled();
          }

          const { id } = yield* tatr.createFromText(text);
          return TaskBrowserMessage.Saved({ id, segments: yield* tatr.segments });
        }).pipe(
          Effect.scoped,
          Effect.catchTags({
            EditorError: failed,
            TaskParseError: failed,
            TaskWriteError: failed,
            ConfigError: failed,
          }),
          Effect.orDie,
        );
    }),
  );
}

/**
 * A task's own file opened in `$EDITOR`, as `tatr open` does. Located rather
 * than read, so a task whose front matter is broken can be opened to fix it.
 */
export class EditTask extends Command.Service<EditTask>()("TaskBrowser/EditTask", {
  args: { id: Schema.String },
  success: TaskBrowserMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;
      const terminal = yield* Terminal;
      const editor = yield* Editor;

      return ({ id }) =>
        Effect.gen(function* () {
          const { file } = yield* tatr.locate(id);
          yield* terminal.suspended(editor.open(file));

          return TaskBrowserMessage.Saved({ id, segments: yield* tatr.segments });
        }).pipe(Effect.catchTags({ EditorError: failed, TaskNotFound: failed }), Effect.orDie);
    }),
  );
}

/** Deletes tasks, all or none. Tracked by the repo's vcs, so it does not ask. */
export class RemoveTasks extends Command.Service<RemoveTasks>()("TaskBrowser/RemoveTasks", {
  args: { ids: Schema.Array(Schema.String) },
  success: TaskBrowserMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ ids }) =>
        Effect.gen(function* () {
          const { removed } = yield* tatr.remove(ids);
          return TaskBrowserMessage.Removed({ removed, segments: yield* tatr.segments });
        }).pipe(Effect.catchTag("TaskNotFound", failed), Effect.orDie);
    }),
  );
}

/** One command line change applied to every task it targets, in turn. */
export class ApplyChange extends Command.Service<ApplyChange>()("TaskBrowser/ApplyChange", {
  args: {
    ids: Schema.Array(Schema.String),
    addTags: Schema.optionalKey(Schema.Array(Schema.String)),
    removeTags: Schema.optionalKey(Schema.Array(Schema.String)),
    closed: Schema.optionalKey(Schema.Boolean),
    priority: Schema.optionalKey(Schema.Int),
    done: Schema.String,
  },
  success: TaskBrowserMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ ids, done, ...patch }) =>
        Effect.gen(function* () {
          yield* Effect.forEach(ids, (id) => tatr.change(id, patch), { discard: true });
          return TaskBrowserMessage.Applied({ segments: yield* tatr.segments, done });
        }).pipe(
          Effect.catchTags({
            TaskNotFound: failed,
            TaskParseError: failed,
            TaskWriteError: failed,
            ConfigError: failed,
          }),
          Effect.orDie,
        );
    }),
  );
}
