import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { getTreeSitterClient } from "@opentui/core";
import { Segments, TaskDetail, TaskTag, type TaskInfo } from "@tatr-node/contract";
import { Effect, FileSystem, Option, Schema } from "effect";
import { Command, Component, Renderer, UiSchema } from "effect/ui";

import { PreviewPlacement } from "../schema.ts";
import { Editor, TatrService, Terminal, type TaskChangePatch } from "../services/index.ts";
import { registerCodeStyles, theme } from "./theme.ts";

// At or above this many columns the preview sits to the right of the list.
const splitBreakpoint = 100;

// The share of the width the list gets when the preview sits beside it.
const listShare = 0.45;

// Rows kept between the selection and the list's edges while moving, as vim's
// `scrolloff`. It also brings a segment's header into view with its first task.
const scrollMargin = 2;

const Notice = Schema.Struct({ text: Schema.String, error: Schema.Boolean });

const TaskBrowserMessage = UiSchema.TaggedEnum({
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
  OpenedCommandLine: {},
  RanCommand: { line: Schema.String },
  Applied: { segments: Segments, done: Schema.String },
});

const Viewport = OpenTui.ref("TaskBrowser.viewport", "scrollbox");
const Preview = OpenTui.ref("TaskBrowser.preview", "scrollbox");
const PreviewMarkdown = OpenTui.ref("TaskBrowser.previewMarkdown", "markdown");
const Selected = OpenTui.ref("TaskBrowser.selected", "box");

// Lines a shift+j/k moves the preview by.
const previewStep = 3;

/** Colours code in the preview, once the markdown it lives in has rendered. */
const StyleCode = Command.make("TaskBrowser/StyleCode", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const markdown = yield* refs.lookup(PreviewMarkdown);

    if (Option.isSome(markdown)) {
      registerCodeStyles(markdown.value.syntaxStyle);
    }

    return Component.noop;
  }),
);

/** Keeps the selected row `scrollMargin` rows inside the list, after the render
 * that moved it has committed. OpenTUI does the arithmetic, and again once the
 * next layout lands. */
const Reveal = Command.make("TaskBrowser/Reveal", {}, () =>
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

export const TaskBrowser = OpenTui.component({
  name: "TaskBrowser",
  props: Schema.Struct({
    segments: Segments,
    preview: PreviewPlacement,
    width: Schema.Number,
  }),
  model: Schema.Struct({
    // The cursor, by id so it survives regrouping and resizes.
    selectedId: Schema.NullOr(Schema.String),
    // Only used below the breakpoint, where the preview takes the whole screen.
    screen: Schema.Literals(["list", "preview"]),
    // Where the preview sits from the breakpoint up; hidden falls back to
    // the narrow layout, where `enter` still opens it.
    placement: PreviewPlacement,
    width: Schema.Number,
    preview: Schema.NullOr(TaskDetail),
    previewError: Schema.NullOr(Schema.String),
    // Reloaded after anything that writes, so changes show without a restart.
    segments: Segments,
    // What the last action did or why it failed, until the next one or a move.
    notice: Schema.NullOr(Notice),
    // Where `v` started; the range runs from here to the cursor.
    anchor: Schema.NullOr(Schema.String),
    // Picked with `space` or a whole segment with `V`, alongside the range.
    marked: Schema.Array(Schema.String),
    commandLine: Schema.Boolean,
  }),
  message: TaskBrowserMessage,
}).make({
  init: ($) => {
    const selectedId = ordered($.props.segments)[0] ?? null;
    const next = $.set({
      selectedId,
      screen: "list",
      placement: $.props.preview,
      width: $.props.width,
      preview: null,
      previewError: null,
      segments: $.props.segments,
      notice: null,
      anchor: null,
      marked: [],
      commandLine: false,
    });

    return selectedId === null ? next : next.run(LoadPreview.make({ id: selectedId }));
  },
  update: {
    // Moving clears the old preview, loads the new one and keeps the row in view.
    Moved: ($, { to }) => {
      const id = target($.model.segments, $.model.selectedId, to);

      return id === null || id === $.model.selectedId
        ? $.model
        : $.evolve({ selectedId: id, preview: null, previewError: null, notice: null }).run(
            Reveal.make(),
            LoadPreview.make({ id }),
          );
    },
    PressedOpen: ($) =>
      $.model.selectedId === null || isSplit($.model.width, $.model.placement)
        ? $.model
        : $.evolve({ screen: "preview" as const }),
    // Back on the list the selected row is rendered again, so reveal it.
    PressedBack: ($) => $.evolve({ screen: "list" as const }).run(Reveal.make()),
    // Backs out of whatever is innermost: the command line, the narrow
    // preview, then the selection.
    Escaped: ($) =>
      $.model.commandLine
        ? $.evolve({ commandLine: false })
        : $.model.screen === "preview" && !isSplit($.model.width, $.model.placement)
          ? $.evolve({ screen: "list" as const }).run(Reveal.make())
          : $.evolve({ anchor: null, marked: [] }),
    Resized: ($, { width }) => $.evolve({ width }).run(Reveal.make()),
    // Asking for the placement it already has hides the preview.
    Placed: ($, { at }) =>
      $.evolve({ placement: $.model.placement === at ? ("hidden" as const) : at }).run(
        Reveal.make(),
      ),
    // A no-op while the preview is not on screen, as the ref then names nothing.
    ScrolledPreview: ($, { by }) =>
      $.run(OpenTuiCommand.scrollBy(Preview, { x: 0, y: by }, () => Component.noop)),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit()),
    LoadedPreview: ($, { detail }) =>
      detail.id === $.model.selectedId
        ? $.evolve({ preview: detail, previewError: null }).run(StyleCode.make())
        : $.model,
    PreviewFailed: ($, { id, message }) =>
      id === $.model.selectedId ? $.evolve({ preview: null, previewError: message }) : $.model,
    RequestedCreate: ($) => $.run(CreateTask.make()),
    RequestedEdit: ($) =>
      $.model.selectedId === null ? $.model : $.run(EditTask.make({ id: $.model.selectedId })),
    // The task is selected, so the cursor lands where it was filed.
    Saved: ($, { id, segments }) =>
      $.evolve({ segments, selectedId: id, preview: null, previewError: null, notice: null }).run(
        Reveal.make(),
        LoadPreview.make({ id }),
      ),
    SaveCancelled: ($) => $.model,
    Failed: ($, { message }) => $.evolve({ notice: { text: message, error: true } }),
    // A second `v` leaves visual mode but keeps the range, folded into the
    // marked tasks, so `space` can go on adding to it; `escape` is what clears.
    ToggledVisual: ($) =>
      $.model.anchor === null
        ? $.evolve({ anchor: $.model.selectedId })
        : $.evolve({ anchor: null, marked: [...selection($.model)] }),
    // Toggles like `space`: a segment already selected in full is let go. Any
    // open range is folded in first, as a second `v` would.
    SelectedSegment: ($) => {
      const segment = $.model.segments.segments.find((one) =>
        one.ids.includes($.model.selectedId ?? ""),
      );
      if (segment === undefined) return $.model;

      const chosen = selection($.model);
      const marked = segment.ids.every((id) => chosen.has(id))
        ? [...chosen].filter((id) => !segment.ids.includes(id))
        : [...new Set([...chosen, ...segment.ids])];

      return $.evolve({ anchor: null, marked });
    },
    ToggledMark: ($) => {
      const id = $.model.selectedId;
      if (id === null) return $.model;
      return $.evolve({
        marked: $.model.marked.includes(id)
          ? $.model.marked.filter((one) => one !== id)
          : [...$.model.marked, id],
      });
    },
    RequestedDelete: ($) => {
      const ids = targets($.model);
      return ids.length === 0 ? $.model : $.run(RemoveTasks.make({ ids }));
    },
    // The cursor moves on to the first task after the removed ones.
    Removed: ($, { removed, segments }) => {
      const id = afterRemoving($.model.segments, segments, removed);
      const next = $.evolve({
        segments,
        selectedId: id,
        anchor: null,
        marked: [],
        preview: null,
        previewError: null,
        notice: { text: `Removed ${count(removed.length)}`, error: false },
      });
      return id === null ? next : next.run(Reveal.make(), LoadPreview.make({ id }));
    },
    OpenedCommandLine: ($) => $.evolve({ commandLine: true, notice: null }),
    RanCommand: ($, { line }) => {
      const closed = $.evolve({ commandLine: false });
      const command = parseCommand(line);

      if (command._tag === "Empty") return closed;
      if (command._tag === "Quit") return $.run(OpenTuiCommand.quit());
      if (command._tag === "Invalid") {
        return $.evolve({ commandLine: false, notice: { text: command.message, error: true } });
      }

      const ids = targets($.model);
      return ids.length === 0
        ? closed
        : closed.run(
            ApplyChange.make({
              ids,
              ...command.patch,
              done: `${command.done} ${count(ids.length)}`,
            }),
          );
    },
    Applied: ($, { segments, done }) =>
      $.evolve({ segments, anchor: null, marked: [], notice: { text: done, error: false } }).run(
        Reveal.make(),
      ),
  },
  subscriptions: () => [
    OpenTuiSubscription.onResize(({ width }) => TaskBrowserMessage.Resized({ width })),
    OpenTuiSubscription.shortcuts([
      { key: "j", shift: false, message: TaskBrowserMessage.Moved({ to: "next" }) },
      { key: "j", shift: true, message: TaskBrowserMessage.ScrolledPreview({ by: previewStep }) },
      { key: "down", message: TaskBrowserMessage.Moved({ to: "next" }) },
      { key: "k", shift: false, message: TaskBrowserMessage.Moved({ to: "previous" }) },
      { key: "k", shift: true, message: TaskBrowserMessage.ScrolledPreview({ by: -previewStep }) },
      { key: "up", message: TaskBrowserMessage.Moved({ to: "previous" }) },
      { key: "g", shift: false, message: TaskBrowserMessage.Moved({ to: "first" }) },
      { key: "g", shift: true, message: TaskBrowserMessage.Moved({ to: "last" }) },
      { key: "]", message: TaskBrowserMessage.Moved({ to: "nextSegment" }) },
      { key: "[", message: TaskBrowserMessage.Moved({ to: "previousSegment" }) },
      { key: "return", message: TaskBrowserMessage.PressedOpen() },
      { key: "l", message: TaskBrowserMessage.PressedOpen() },
      // Also from inside the command line, which is otherwise left to type in.
      { key: "escape", whileTyping: true, message: TaskBrowserMessage.Escaped() },
      { key: "h", message: TaskBrowserMessage.PressedBack() },
      { key: "p", shift: false, message: TaskBrowserMessage.Placed({ at: "right" }) },
      { key: "p", shift: true, message: TaskBrowserMessage.Placed({ at: "bottom" }) },
      { key: "c", message: TaskBrowserMessage.RequestedCreate() },
      { key: "e", message: TaskBrowserMessage.RequestedEdit() },
      { key: "v", shift: false, message: TaskBrowserMessage.ToggledVisual() },
      { key: "v", shift: true, message: TaskBrowserMessage.SelectedSegment() },
      { key: "space", message: TaskBrowserMessage.ToggledMark() },
      { key: "d", message: TaskBrowserMessage.RequestedDelete() },
      { key: ":", message: TaskBrowserMessage.OpenedCommandLine() },
      { key: "s", message: TaskBrowserMessage.OpenedCommandLine() },
      { key: "q", message: TaskBrowserMessage.RequestedQuit() },
    ]),
  ],
  view: (h, model) => {
    const { tasks, unique, segments } = model.segments;
    const split = isSplit(model.width, model.placement);
    const below = split && model.placement === "bottom";
    const showList = split || model.screen === "list";
    const showPreview = split || model.screen === "preview";
    const chosen = selection(model);
    // Columns the list pane gets, and what is left inside its border and the
    // selection marker.
    const listWidth = split && !below ? Math.floor(model.width * listShare) : model.width;
    const rowWidth = listWidth - 3;

    const idText = (id: string, isSelected: boolean) => {
      const cut = Math.max(0, id.length - (unique[id] ?? id.length));
      return [
        h.span.style({ fg: isSelected ? theme.text : theme.muted }).children(id.slice(0, cut)),
        h.b.style({ fg: theme.unique }).children(id.slice(cut)),
      ];
    };

    const row = (id: string) => {
      const task = tasks[id]!;
      const isSelected = id === model.selectedId;
      const muted = isSelected ? theme.text : theme.muted;
      // Marker, priority, id and the spaces between take a fixed width.
      const fixed = 1 + 3 + 1 + id.length + 2;
      const tags = task.tags.length > 0 ? `  ${task.tags.join(" ")}` : "";
      // Tags give way before the title gets squeezed below ~12 columns.
      const showTags = rowWidth - fixed - tags.length >= Math.min(12, task.title.length);

      // A box rather than one text, so the selection's background spans the
      // pane: the title takes what is left and pushes the tags to the edge.
      const box = h.box
        .key(id)
        .style({
          flexDirection: "row",
          flexShrink: 0,
          backgroundColor: isSelected ? theme.selectedBg : "transparent",
        })
        .children(
          h.text
            .style({ wrapMode: "none", flexShrink: 0 })
            .children(
              h.span
                .style({ fg: isSelected ? theme.text : theme.accent })
                .children(isSelected ? "▌" : " "),
              h.span.style({ fg: muted }).children(String(task.priority).padStart(3)),
              " ",
              ...idText(id, isSelected),
              "  ",
            ),
          h.text
            .style({
              fg: chosen.has(id) ? theme.picked : theme.text,
              wrapMode: "none",
              truncate: true,
              flexGrow: 1,
              flexShrink: 1,
            })
            .children(isSelected ? h.b(task.title) : task.title),
          showTags
            ? h.text.style({ fg: muted, wrapMode: "none", flexShrink: 0 }).children(tags)
            : null,
        );

      return isSelected ? box.ref(Selected) : box;
    };

    const segmentHeader = (name: string, count: number) => {
      const label = `  ${count} `;
      return h.text
        .style({ wrapMode: "none" })
        .children(
          h.b(name),
          h.span
            .style({ fg: theme.muted })
            .children(label + "─".repeat(Math.max(0, rowWidth - name.length - label.length))),
        );
    };

    const listPane = h.box
      .key("list")
      .style({
        flexDirection: "column",
        border: true,
        borderStyle: "rounded",
        borderColor: split || model.screen === "list" ? theme.borderFocused : theme.border,
        ...(split && !below ? { width: listWidth } : fill),
      })
      .title(" Tasks ")
      .children(
        h.scrollbox
          .ref(Viewport)
          .style({ flexGrow: 1 })
          .children(
            h.box.style({ flexDirection: "column", flexShrink: 0 }).children(
              ...segments.map((segment) =>
                h.box
                  .key(segment.name)
                  .style({ flexDirection: "column", marginBottom: 1 })
                  .children(
                    segmentHeader(segment.name, segment.ids.length),
                    ...segment.ids.map(row),
                  ),
              ),
            ),
          ),
      );

    const previewBody = (detail: TaskDetail) => [
      h.text.style({ fg: theme.text }).children(h.b(detail.info.title)),
      h.text.style({ fg: theme.muted, marginBottom: 1 }).children(metaLine(detail.info)),
      detail.body.trim() === ""
        ? h.text.style({ fg: theme.muted }).children(h.i("No description"))
        : h.markdown.ref(PreviewMarkdown).style({
            content: detail.body,
            conceal: true,
            // Without a client fenced code is never highlighted. OpenTUI ships the
            // grammars for javascript, typescript, tsx, markdown and zig.
            treeSitterClient: getTreeSitterClient(),
          }),
    ];

    const previewPane = h.box
      .key("preview")
      .style({
        flexDirection: "column",
        border: true,
        borderStyle: "rounded",
        borderColor: !split && model.screen === "preview" ? theme.borderFocused : theme.border,
        ...fill,
      })
      .title(model.selectedId === null ? " Preview " : ` ${model.selectedId} `)
      .children(
        // Keyed by task, so each task's preview starts scrolled to the top.
        h.scrollbox
          .key(`preview:${model.selectedId ?? ""}`)
          .ref(Preview)
          .style({ flexGrow: 1 })
          .children(
            h.box
              .style({ flexDirection: "column", flexShrink: 0, paddingX: 1 })
              .children(
                ...(model.selectedId === null
                  ? [h.text.style({ fg: theme.muted }).children("No task selected")]
                  : model.previewError !== null
                    ? [h.text.style({ fg: theme.muted }).children(model.previewError)]
                    : model.preview === null
                      ? [h.text.style({ fg: theme.muted }).children("Loading…")]
                      : previewBody(model.preview)),
              ),
          ),
      );

    const keyHint = (key: string, label: string) => [
      h.span.style({ fg: theme.text }).children(key),
      h.span.style({ fg: theme.muted }).children(` ${label}  `),
    ];

    const commandLine = h.box
      .key("command")
      .style({ flexDirection: "row", paddingX: 1, flexShrink: 0, height: 1 })
      .children(
        h.text.style({ fg: theme.text, flexShrink: 0 }).children(":"),
        h.input
          .focused(true)
          .style({ flexGrow: 1, placeholder: "tag x · untag x · close · open · q" })
          .on("enter", ({ value }) => TaskBrowserMessage.RanCommand({ line: value })),
      );

    const footer = h.text
      .key("footer")
      .style({ wrapMode: "none", truncate: true, paddingX: 1, flexShrink: 0 })
      .children(
        ...(model.notice === null
          ? []
          : [
              h.span
                .style({ fg: model.notice.error ? theme.error : theme.muted })
                .children(`${model.notice.text.split("\n")[0]}  `),
            ]),
        ...(model.anchor !== null || chosen.size > 0
          ? [
              h.b.style({ fg: theme.picked }).children(model.anchor === null ? "SELECT" : "VISUAL"),
              h.span.style({ fg: theme.muted }).children(` ${chosen.size}  `),
              ...keyHint("d", "delete"),
              ...keyHint(":", "command"),
              ...keyHint("esc", "clear"),
            ]
          : [
              ...keyHint("j/k", "move"),
              ...keyHint("[/]", "segment"),
              ...keyHint("J/K", "scroll preview"),
              ...keyHint("p/P", "preview"),
              ...keyHint("v/V/space", "select"),
              ...keyHint("c", "new"),
              ...keyHint("e", "edit"),
              ...keyHint(":", "command"),
              ...(split
                ? []
                : model.screen === "list"
                  ? keyHint("enter", "open")
                  : keyHint("esc", "back")),
              ...keyHint("q", "quit"),
            ]),
      );

    const header = h.text
      .style({ wrapMode: "none", paddingX: 1, flexShrink: 0 })
      .children(
        h.b.style({ fg: theme.accent }).children("tatr"),
        h.span.style({ fg: theme.muted }).children(`  ${ordered(model.segments).length} listed`),
      );

    return h.box
      .style({ flexDirection: "column", flexGrow: 1 })
      .children(
        header,
        h.box
          .style({ flexDirection: below ? "column" : "row", ...fill })
          .children(showList ? listPane : null, showPreview ? previewPane : null),
        model.commandLine ? commandLine : footer,
      );
  },
});

/** Takes an even share of what its parent has, whatever its content measures.
 * Yoga neither shrinks items nor lets them below their content by default, so
 * a long list would otherwise push the preview over the footer. */
const fill = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0 } as const;

const isSplit = (width: number, placement: PreviewPlacement) =>
  width >= splitBreakpoint && placement !== "hidden";

const count = (n: number) => (n === 1 ? "1 task" : `${n} tasks`);

const metaLine = (info: TaskInfo) =>
  [
    `priority ${info.priority}`,
    ...(info.tags.length > 0 ? [info.tags.join(", ")] : []),
    ...(info.closed ? ["closed"] : []),
  ].join("  ·  ");

type Command =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Quit" }
  | { readonly _tag: "Invalid"; readonly message: string }
  | { readonly _tag: "Change"; readonly patch: TaskChangePatch; readonly done: string };

/** A command line, read as a vim one is: a name and the words after it. */
const parseCommand = (line: string): Command => {
  const [name, ...words] = line.trim().split(/\s+/).filter(Boolean);

  switch (name) {
    case undefined:
      return { _tag: "Empty" };
    case "q":
    case "quit":
      return { _tag: "Quit" };
    case "close":
      return { _tag: "Change", patch: { closed: true }, done: "Closed" };
    case "open":
    case "reopen":
      return { _tag: "Change", patch: { closed: false }, done: "Reopened" };
    case "tag":
    case "untag": {
      const tags = words.map((word) => Schema.decodeUnknownOption(TaskTag)(word));
      const bad = words.filter((_, i) => Option.isNone(tags[i]!));

      if (words.length === 0) return { _tag: "Invalid", message: `:${name} needs a tag` };
      if (bad.length > 0) return { _tag: "Invalid", message: `Not a tag: ${bad.join(", ")}` };

      const valid = tags.flatMap((tag) => (Option.isSome(tag) ? [tag.value] : []));
      return name === "tag"
        ? { _tag: "Change", patch: { addTags: valid }, done: `Tagged ${valid.join(" ")} on` }
        : { _tag: "Change", patch: { removeTags: valid }, done: `Untagged ${valid.join(" ")} on` };
    }
    default:
      return { _tag: "Invalid", message: `Not a command: ${name}` };
  }
};

interface SelectionState {
  readonly segments: Segments;
  readonly selectedId: string | null;
  readonly anchor: string | null;
  readonly marked: ReadonlyArray<string>;
}

/** The marked tasks and the visual range, together. */
const selection = ({ segments, selectedId, anchor, marked }: SelectionState) => {
  const all = ordered(segments);
  const from = anchor === null ? -1 : all.indexOf(anchor);
  const to = all.indexOf(selectedId ?? "");
  const range =
    from === -1 || to === -1 ? [] : all.slice(Math.min(from, to), Math.max(from, to) + 1);
  return new Set([...marked, ...range]);
};

/** What an action applies to: the selection, or the cursor when there is none,
 * the way a vim command takes a range or the current line. */
const targets = (state: SelectionState) => {
  const chosen = selection(state);
  return chosen.size > 0
    ? ordered(state.segments).filter((id) => chosen.has(id))
    : state.selectedId === null
      ? []
      : [state.selectedId];
};

/** The first task still there after the last removed one, or else before it. */
const afterRemoving = (before: Segments, after: Segments, removed: ReadonlyArray<string>) => {
  const left = new Set(ordered(after));
  const all = ordered(before);
  const last = Math.max(...removed.map((id) => all.indexOf(id)));
  return (
    all.slice(last + 1).find((id) => left.has(id)) ??
    all
      .slice(0, last)
      .reverse()
      .find((id) => left.has(id)) ??
    ordered(after)[0] ??
    null
  );
};

// Every id in display order: segment by segment, each in the repo's order.
const ordered = (segments: Segments) => segments.segments.flatMap((segment) => segment.ids);

/** Where a move lands, clamped at both ends of the list. */
const target = (
  segments: Segments,
  selectedId: string | null,
  to: "next" | "previous" | "first" | "last" | "nextSegment" | "previousSegment",
) => {
  switch (to) {
    case "next":
      return offset(segments, selectedId, 1);
    case "previous":
      return offset(segments, selectedId, -1);
    case "first":
      return ordered(segments)[0] ?? null;
    case "last":
      return ordered(segments).at(-1) ?? null;
    case "nextSegment":
      return segmentJump(segments, selectedId, 1);
    case "previousSegment":
      return segmentJump(segments, selectedId, -1);
  }
};

// Moves the selection through the flattened list, clamped at both ends.
const offset = (segments: Segments, selectedId: string | null, delta: number) => {
  const all = ordered(segments);
  const index = all.indexOf(selectedId ?? "");
  return all[Math.min(Math.max(index + delta, 0), all.length - 1)] ?? null;
};

// The first task of the next (or previous) segment that has any.
const segmentJump = (segments: Segments, selectedId: string | null, delta: 1 | -1) => {
  const filled = segments.segments.filter((segment) => segment.ids.length > 0);
  const current = filled.findIndex((segment) => segment.ids.includes(selectedId ?? ""));
  const target = filled[Math.min(Math.max(current + delta, 0), filled.length - 1)];
  return target?.ids[0] ?? selectedId;
};
