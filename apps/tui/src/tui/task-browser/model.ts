import { OpenTui } from "@effect/ui-opentui";
import { Segments, TaskDetail, ViewQuery } from "@tatr-node/contract";
import { Effect, FileSystem, Option, Schema } from "effect";
import { Command, Component, Renderer, UiSchema } from "effect/ui";

import { PreviewPlacement, TuiDraftConfig } from "../../schema.ts";
import { Editor, TatrService, Terminal } from "../../services/index.ts";
import { registerCodeStyles } from "../theme.ts";
import { scrollMargin } from "./layout.ts";

/** What the last action did or why it failed, shown in the footer. */
export const Notice = Schema.Struct({ text: Schema.String, error: Schema.Boolean });

/** `visual` while a `v` range is open, `select` once something is kept. */
export const SelectionMode = Schema.Literals(["normal", "visual", "select"]);

/** What the browser asks of the view on screen, through a prop: `seq` changes
 * with every request, so asking for the same thing twice still lands. */
export const ViewRequest = Schema.Struct({
  seq: Schema.Number,
  action: Schema.TaggedUnion({
    Apply: {
      addTags: Schema.optionalKey(Schema.Array(Schema.String)),
      removeTags: Schema.optionalKey(Schema.Array(Schema.String)),
      closed: Schema.optionalKey(Schema.Boolean),
      priority: Schema.optionalKey(Schema.Int),
      done: Schema.String,
    },
    Delete: {},
    Reload: { select: Schema.NullOr(Schema.String) },
    Clear: {},
  }),
});
export type ViewRequest = typeof ViewRequest.Type;

export const TaskBrowserMessage = UiSchema.TaggedEnum({
  SwitchedView: { by: Schema.Number },
  ChoseView: { index: Schema.Number },
  CursorMoved: { id: Schema.NullOr(Schema.String) },
  SelectionChanged: { mode: SelectionMode, count: Schema.Number },
  Noticed: { notice: Notice },
  Retagged: { tags: Schema.Array(Schema.String) },
  PressedOpen: {},
  PressedBack: {},
  Escaped: {},
  Resized: { width: Schema.Number },
  Placed: { at: PreviewPlacement },
  RequestedQuit: {},
  LoadedPreview: { detail: TaskDetail },
  PreviewFailed: { id: Schema.String, message: Schema.String },
  RequestedCreate: {},
  RequestedEdit: {},
  Saved: { id: Schema.String },
  SaveCancelled: {},
  Failed: { message: Schema.String },
  OpenedCommandLine: { text: Schema.String },
  RanCommand: { line: Schema.String },
});

export const TaskViewMessage = UiSchema.TaggedEnum({
  Moved: {
    to: Schema.Literals(["next", "previous", "first", "last", "nextSegment", "previousSegment"]),
  },
  Clicked: { id: Schema.String },
  ToggledVisual: {},
  SelectedSegment: {},
  ToggledMark: {},
  RequestedDrop: {},
  Requested: { request: ViewRequest },
  Loaded: { segments: Segments, select: Schema.NullOr(Schema.String) },
  Removed: { removed: Schema.Array(Schema.String), segments: Segments },
  Applied: { segments: Segments, done: Schema.String },
  Failed: { message: Schema.String },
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

// Tags joined the way the cli writes them, so a draft reads like a saved task.
function draftTemplate(matter: string) {
  return `---\n${matter}\n---\n\n`;
}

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
          const matter = yield* Effect.flatMap(tatr.config, ({ draft }) =>
            TuiDraftConfig.intoMatter(draft),
          );
          const draft = draftTemplate(matter);
          const file = yield* fs.makeTempFileScoped({ prefix: "tatr-", suffix: ".md" });
          yield* fs.writeFileString(file, draft);
          yield* terminal.suspended(editor.open(file));

          const text = yield* fs.readFileString(file);

          if (text.trim() === draft.trim()) {
            return TaskBrowserMessage.SaveCancelled();
          }

          const { id } = yield* tatr.createFromText(text);
          return TaskBrowserMessage.Saved({ id });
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
      const terminal = yield* Terminal;
      const editor = yield* Editor;
      const tatr = yield* TatrService;

      return ({ id }) =>
        Effect.gen(function* () {
          const { file } = yield* tatr.locate(id);
          yield* terminal.suspended(editor.open(file));

          return TaskBrowserMessage.Saved({ id });
        }).pipe(Effect.catchTags({ EditorError: failed, TaskNotFound: failed }), Effect.orDie);
    }),
  );
}

const viewFailed = (view: { readonly name: string }) => (err: { readonly message: string }) =>
  Effect.succeed(TaskViewMessage.Failed({ message: `View ${view.name}: ${err.message}` }));

/** A view's tasks, grouped into its sections. Switching views or reloading
 * interrupts a load still running. */
export class LoadView extends Command.Service<LoadView>()("TaskBrowser/LoadView", {
  args: { view: ViewQuery, select: Schema.NullOr(Schema.String) },
  success: TaskViewMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ view, select }) =>
        tatr.view(view).pipe(
          Effect.map((segments) => TaskViewMessage.Loaded({ segments, select })),
          // Named after the view the query came from, which may be one this
          // view excepts.
          Effect.catchTag("InvalidQuery", (err) =>
            viewFailed({ name: err.view ?? view.name })({
              message:
                err.segment === undefined
                  ? `filter does not parse: ${err.message}`
                  : `match of ${err.segment} does not parse: ${err.message}`,
            }),
          ),
          Effect.orDie,
        );
    }),
  );
}

/** Deletes tasks, all or none. Tracked by the repo's vcs, so it does not ask. */
export class RemoveTasks extends Command.Service<RemoveTasks>()("TaskBrowser/RemoveTasks", {
  args: { view: ViewQuery, ids: Schema.Array(Schema.String) },
  success: TaskViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ view, ids }) =>
        Effect.gen(function* () {
          const { removed } = yield* tatr.remove(ids);
          return TaskViewMessage.Removed({ removed, segments: yield* tatr.view(view) });
        }).pipe(
          Effect.catchTags({ TaskNotFound: viewFailed(view), InvalidQuery: viewFailed(view) }),
          Effect.orDie,
        );
    }),
  );
}

/** One command line change applied to every task it targets, in turn. */
export class ApplyChange extends Command.Service<ApplyChange>()("TaskBrowser/ApplyChange", {
  args: {
    view: ViewQuery,
    ids: Schema.Array(Schema.String),
    addTags: Schema.optionalKey(Schema.Array(Schema.String)),
    removeTags: Schema.optionalKey(Schema.Array(Schema.String)),
    closed: Schema.optionalKey(Schema.Boolean),
    priority: Schema.optionalKey(Schema.Int),
    done: Schema.String,
  },
  success: TaskViewMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const tatr = yield* TatrService;

      return ({ view, ids, done, ...patch }) =>
        Effect.gen(function* () {
          yield* Effect.forEach(ids, (id) => tatr.change(id, patch), { discard: true });
          return TaskViewMessage.Applied({ segments: yield* tatr.view(view), done });
        }).pipe(
          Effect.catchTags({
            TaskNotFound: viewFailed(view),
            TaskParseError: viewFailed(view),
            TaskWriteError: viewFailed(view),
            ConfigError: viewFailed(view),
            InvalidQuery: viewFailed(view),
          }),
          Effect.orDie,
        );
    }),
  );
}
