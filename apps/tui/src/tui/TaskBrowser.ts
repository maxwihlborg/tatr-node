import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { getTreeSitterClient } from "@opentui/core";
import { Segments, TaskDetail, type TaskInfo } from "@tatr-node/contract";
import { Effect, FileSystem, Option, Schema } from "effect";
import { Command, Component, Renderer, UiSchema } from "effect/ui";

import { PreviewPlacement } from "../schema.ts";
import { Editor, TatrService, Terminal } from "../services/index.ts";
import { registerCodeStyles, theme } from "./theme.ts";

// At or above this many columns the preview sits to the right of the list.
const splitBreakpoint = 100;

// The share of the width the list gets when the preview sits beside it.
const listShare = 0.45;

// Rows kept between the selection and the list's edges while moving, as vim's
// `scrolloff`. It also brings a segment's header into view with its first task.
const scrollMargin = 2;

const TaskBrowserMessage = UiSchema.TaggedEnum({
  Moved: {
    to: Schema.Literals(["next", "previous", "first", "last", "nextSegment", "previousSegment"]),
  },
  PressedOpen: {},
  PressedBack: {},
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
  SaveFailed: { message: Schema.String },
});

const Viewport = OpenTui.ref("TaskBrowser.viewport", "scrollbox");
const Preview = OpenTui.ref("TaskBrowser.preview", "scrollbox");
const PreviewMarkdown = OpenTui.ref("TaskBrowser.previewMarkdown", "markdown");

// Lines a shift+j/k moves the preview by.
const previewStep = 3;
const Selected = OpenTui.ref("TaskBrowser.selected", "box");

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

const saveFailed = (err: { readonly message: string }) =>
  Effect.succeed(TaskBrowserMessage.SaveFailed({ message: err.message }));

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
            EditorError: saveFailed,
            TaskParseError: saveFailed,
            TaskWriteError: saveFailed,
            ConfigError: saveFailed,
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
        }).pipe(
          Effect.catchTags({ EditorError: saveFailed, TaskNotFound: saveFailed }),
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
    // Selection is by id so it survives regrouping and resizes.
    selectedId: Schema.NullOr(Schema.String),
    // Only used below the breakpoint, where the preview takes the whole screen.
    screen: Schema.Literals(["list", "preview"]),
    // Where the preview sits from the breakpoint up; hidden falls back to
    // the narrow layout, where `enter` still opens it.
    placement: Schema.Literals(["right", "bottom", "hidden"]),
    width: Schema.Number,
    preview: Schema.NullOr(TaskDetail),
    previewError: Schema.NullOr(Schema.String),
    // Reloaded after a create, so a new task shows up without a restart.
    segments: Segments,
    // Why the last create or edit did not land, until the next one or a move.
    notice: Schema.NullOr(Schema.String),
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
    SaveFailed: ($, { message }) => $.evolve({ notice: message }),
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
      { key: "escape", message: TaskBrowserMessage.PressedBack() },
      { key: "h", message: TaskBrowserMessage.PressedBack() },
      { key: "p", shift: false, message: TaskBrowserMessage.Placed({ at: "right" }) },
      { key: "p", shift: true, message: TaskBrowserMessage.Placed({ at: "bottom" }) },
      { key: "c", message: TaskBrowserMessage.RequestedCreate() },
      { key: "e", message: TaskBrowserMessage.RequestedEdit() },
      { key: "q", message: TaskBrowserMessage.RequestedQuit() },
    ]),
  ],
  view: (h, model) => {
    const { tasks, unique, segments } = model.segments;
    const split = isSplit(model.width, model.placement);
    const below = split && model.placement === "bottom";
    const showList = split || model.screen === "list";
    const showPreview = split || model.screen === "preview";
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
            .style({ fg: theme.text, wrapMode: "none", truncate: true, flexGrow: 1, flexShrink: 1 })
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

    const footer = h.text
      .style({ wrapMode: "none", truncate: true, paddingX: 1, flexShrink: 0 })
      .children(
        ...(model.notice === null
          ? []
          : [h.span.style({ fg: theme.error }).children(`${model.notice.split("\n")[0]}  `)]),
        ...keyHint("j/k", "move"),
        ...keyHint("[/]", "segment"),
        ...keyHint("g/G", "top/bottom"),
        ...keyHint("J/K", "scroll preview"),
        ...keyHint("p/P", "preview right/bottom"),
        ...keyHint("c", "new"),
        ...keyHint("e", "edit"),
        ...(split
          ? []
          : model.screen === "list"
            ? keyHint("enter", "open")
            : keyHint("esc", "back")),
        ...keyHint("q", "quit"),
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
        footer,
      );
  },
});

/** Takes an even share of what its parent has, whatever its content measures.
 * Yoga neither shrinks items nor lets them below their content by default, so
 * a long list would otherwise push the preview over the footer. */
const fill = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0 } as const;

const isSplit = (width: number, placement: "right" | "bottom" | "hidden") =>
  width >= splitBreakpoint && placement !== "hidden";

const metaLine = (info: TaskInfo) =>
  [
    `priority ${info.priority}`,
    ...(info.tags.length > 0 ? [info.tags.join(", ")] : []),
    ...(info.closed ? ["closed"] : []),
  ].join("  ·  ");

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
