import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { Segments, TaskDetail } from "@tatr-node/contract";
import { Schema } from "effect";
import { Component } from "effect/ui";

import {
  afterRemoving,
  count,
  ordered,
  selection,
  tagsOf,
  target,
  targets,
} from "../../lib/browse.ts";
import { parseCommand } from "../../lib/command-line.ts";
import { PreviewPlacement } from "../../schema.ts";
import { theme } from "../theme.ts";
import { CommandLine } from "./command-line.ts";
import { Footer } from "./footer.ts";
import { fill, isSplit, listShare, previewStep } from "./layout.ts";
import {
  ApplyChange,
  CreateTask,
  EditTask,
  LoadPreview,
  Notice,
  Preview,
  RemoveTasks,
  Reveal,
  StyleCode,
  TaskBrowserMessage,
} from "./model.ts";
import { PreviewPane } from "./preview-pane.ts";
import { TaskList } from "./task-list.ts";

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
    // What the command line opened with, or null while it is closed.
    commandLine: Schema.NullOr(Schema.String),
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
      commandLine: null,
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
    // A click lands the cursor on the row, as moving there with keys would.
    Clicked: ($, { id }) =>
      id === $.model.selectedId
        ? $.model
        : $.evolve({ selectedId: id, preview: null, previewError: null, notice: null }).run(
            Reveal.make(),
            LoadPreview.make({ id }),
          ),
    PressedOpen: ($) =>
      $.model.selectedId === null || isSplit($.model.width, $.model.placement)
        ? $.model
        : $.evolve({ screen: "preview" as const }),
    // Back on the list the cursor's row is rendered again, so reveal it.
    PressedBack: ($) => $.evolve({ screen: "list" as const }).run(Reveal.make()),
    // Backs out of whatever is innermost: the command line, the narrow
    // preview, then the selection.
    Escaped: ($) =>
      $.model.commandLine !== null
        ? $.evolve({ commandLine: null })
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
    OpenedCommandLine: ($, { text }) => $.evolve({ commandLine: text, notice: null }),
    RanCommand: ($, { line }) => {
      const closed = $.evolve({ commandLine: null });
      const command = parseCommand(line);

      if (command._tag === "Empty") return closed;
      if (command._tag === "Quit") return $.run(OpenTuiCommand.quit());
      if (command._tag === "Invalid") {
        return $.evolve({ commandLine: null, notice: { text: command.message, error: true } });
      }

      const ids = targets($.model);
      if (ids.length === 0) return closed;
      if (command._tag === "Delete") return closed.run(RemoveTasks.make({ ids }));

      return closed.run(
        ApplyChange.make({ ids, ...command.patch, done: `${command.done} ${count(ids.length)}` }),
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
      { key: ":", message: TaskBrowserMessage.OpenedCommandLine({ text: "" }) },
      { key: "s", message: TaskBrowserMessage.OpenedCommandLine({ text: "" }) },
      { key: "t", message: TaskBrowserMessage.OpenedCommandLine({ text: "tag " }) },
      { key: "u", message: TaskBrowserMessage.OpenedCommandLine({ text: "untag " }) },
      { key: "q", message: TaskBrowserMessage.RequestedQuit() },
    ]),
  ],
  view: (h, model) => {
    const split = isSplit(model.width, model.placement);
    const below = split && model.placement === "bottom";
    const chosen = selection(model);

    const list = TaskList(h, {
      key: "list",
      props: {
        segments: model.segments,
        cursor: model.selectedId,
        picked: [...chosen],
        width: split && !below ? Math.floor(model.width * listShare) : model.width,
        fixed: split && !below,
        focused: split || model.screen === "list",
      },
      onEmit: ({ id }) => TaskBrowserMessage.Clicked({ id }),
    });

    const preview = PreviewPane(h, {
      key: "preview",
      props: {
        id: model.selectedId,
        detail: model.preview,
        error: model.previewError,
        focused: !split && model.screen === "preview",
      },
    });

    const bottom =
      model.commandLine === null
        ? Footer(h, {
            key: "footer",
            props: {
              notice: model.notice,
              mode: model.anchor !== null ? "visual" : chosen.size > 0 ? "select" : "normal",
              chosen: chosen.size,
              screen: split ? null : model.screen,
            },
          })
        : CommandLine(h, {
            key: "command",
            props: { start: model.commandLine, tags: tagsOf(model.segments) },
            onEmit: ({ line }) => TaskBrowserMessage.RanCommand({ line }),
          });

    return h.box
      .style({ flexDirection: "column", flexGrow: 1 })
      .children(
        h.text
          .style({ wrapMode: "none", paddingX: 1, flexShrink: 0 })
          .children(
            h.b.style({ fg: theme.accent }).children("tatr"),
            h.span
              .style({ fg: theme.muted })
              .children(`  ${ordered(model.segments).length} listed`),
          ),
        h.box
          .style({ flexDirection: below ? "column" : "row", ...fill })
          .children(
            split || model.screen === "list" ? list : null,
            split || model.screen === "preview" ? preview : null,
          ),
        bottom,
      );
  },
});
