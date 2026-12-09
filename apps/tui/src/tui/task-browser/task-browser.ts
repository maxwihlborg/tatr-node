import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { TaskDetail, ViewQuery } from "@tatr-node/contract";
import { Schema } from "effect";
import { Component } from "effect/ui";

import { dropOf } from "../../lib/browse.ts";
import { parseCommand } from "../../lib/command-line.ts";
import { PreviewPlacement } from "../../schema.ts";
import { theme } from "../theme.ts";
import { CommandLine } from "./command-line.ts";
import { Footer } from "./footer.ts";
import { fill, isSplit, listShare, previewStep } from "./layout.ts";
import {
  CreateTask,
  EditTask,
  LoadPreview,
  Notice,
  Preview,
  SelectionMode,
  StyleCode,
  TaskBrowserMessage,
  ViewRequest,
} from "./model.ts";
import { PreviewPane } from "./preview-pane.ts";
import { TaskView } from "./task-view.ts";

type Action = ViewRequest["action"];

/**
 * The views and what sits around them: the tab bar, the preview, the footer and
 * the command line. The view on screen owns its tasks, cursor and selection;
 * this asks it things through the `request` prop and hears back through events.
 */
export const TaskBrowser = OpenTui.component({
  name: "TaskBrowser",
  props: Schema.Struct({
    views: Schema.Array(ViewQuery),
    preview: PreviewPlacement,
    width: Schema.Number,
  }),
  model: Schema.Struct({
    view: Schema.Number,
    // The cursor of each view, by index, so switching back keeps your place.
    cursors: Schema.Record(Schema.String, Schema.String),
    cursor: Schema.NullOr(Schema.String),
    // Only used below the breakpoint, where the preview takes the whole screen.
    screen: Schema.Literals(["list", "preview"]),
    // Where the preview sits from the breakpoint up; hidden falls back to
    // the narrow layout, where `enter` still opens it.
    placement: PreviewPlacement,
    width: Schema.Number,
    preview: Schema.NullOr(TaskDetail),
    previewError: Schema.NullOr(Schema.String),
    // What the last action did or why it failed, until the next one.
    notice: Schema.NullOr(Notice),
    mode: SelectionMode,
    count: Schema.Number,
    // What the command line opened with, or null while it is closed.
    commandLine: Schema.NullOr(Schema.String),
    request: Schema.NullOr(ViewRequest),
    tags: Schema.Array(Schema.String),
  }),
  message: TaskBrowserMessage,
}).make({
  init: ($) =>
    $.set({
      view: 0,
      cursors: {},
      cursor: null,
      screen: "list",
      placement: $.props.preview,
      width: $.props.width,
      preview: null,
      previewError: null,
      notice: null,
      mode: "normal",
      count: 0,
      commandLine: null,
      request: null,
      tags: [],
    }),
  update: {
    SwitchedView: ($, { by }) => {
      const total = $.props.views.length;
      return total < 2 ? $.model : $.evolve(switchedTo(($.model.view + by + total) % total));
    },
    ChoseView: ($, { index }) =>
      index === $.model.view || index >= $.props.views.length
        ? $.model
        : $.evolve(switchedTo(index)),
    // Every cursor the view reports reloads the preview: after a change the
    // task under it may read differently even where the cursor stayed.
    CursorMoved: ($, { id }) => {
      const next = $.evolve({
        cursor: id,
        cursors: id === null ? $.model.cursors : { ...$.model.cursors, [$.model.view]: id },
        preview: null,
        previewError: null,
      });
      return id === null ? next : next.run(LoadPreview.make({ id }));
    },
    SelectionChanged: ($, { mode, count }) => $.evolve({ mode, count }),
    Noticed: ($, { notice }) => $.evolve({ notice }),
    Retagged: ($, { tags }) => $.evolve({ tags }),
    PressedOpen: ($) =>
      $.model.cursor === null || isSplit($.model.width, $.model.placement)
        ? $.model
        : $.evolve({ screen: "preview" as const }),
    PressedBack: ($) => $.evolve({ screen: "list" as const }),
    // Backs out of whatever is innermost: the command line, the narrow
    // preview, then the view's selection.
    Escaped: ($) =>
      $.model.commandLine !== null
        ? $.evolve({ commandLine: null })
        : $.model.screen === "preview" && !isSplit($.model.width, $.model.placement)
          ? $.evolve({ screen: "list" as const })
          : $.evolve({ request: requested($.model.request, { _tag: "Clear" }) }),
    Resized: ($, { width }) => $.evolve({ width }),
    // Asking for the placement it already has hides the preview.
    Placed: ($, { at }) =>
      $.evolve({ placement: $.model.placement === at ? ("hidden" as const) : at }),
    // A no-op while the preview is not on screen, as the ref then names nothing.
    ScrolledPreview: ($, { by }) =>
      $.run(OpenTuiCommand.scrollBy(Preview, { x: 0, y: by }, () => Component.noop)),
    RequestedQuit: ($) => $.run(OpenTuiCommand.quit()),
    LoadedPreview: ($, { detail }) =>
      detail.id === $.model.cursor
        ? $.evolve({ preview: detail, previewError: null }).run(StyleCode.make())
        : $.model,
    PreviewFailed: ($, { id, message }) =>
      id === $.model.cursor ? $.evolve({ preview: null, previewError: message }) : $.model,
    RequestedCreate: ($) => $.run(CreateTask.make()),
    RequestedEdit: ($) =>
      $.model.cursor === null ? $.model : $.run(EditTask.make({ id: $.model.cursor })),
    // The view reloads with the task selected, so the cursor lands where it
    // was filed, or stays put if this view does not show it.
    Saved: ($, { id }) =>
      $.evolve({
        notice: null,
        request: requested($.model.request, { _tag: "Reload", select: id }),
      }),
    SaveCancelled: ($) => $.model,
    Failed: ($, { message }) => $.evolve({ notice: { text: message, error: true } }),
    OpenedCommandLine: ($, { text }) => $.evolve({ commandLine: text, notice: null }),
    RanCommand: ($, { line }) => {
      const command = parseCommand(line);

      switch (command._tag) {
        case "Empty":
          return $.evolve({ commandLine: null });
        case "Quit":
          return $.run(OpenTuiCommand.quit());
        case "Invalid":
          return $.evolve({ commandLine: null, notice: { text: command.message, error: true } });
        case "Delete":
          return $.evolve({
            commandLine: null,
            request: requested($.model.request, { _tag: "Delete" }),
          });
        case "Change":
          return $.evolve({
            commandLine: null,
            request: requested($.model.request, {
              _tag: "Apply",
              ...command.patch,
              done: command.done,
            }),
          });
      }
    },
  },
  subscriptions: () => [
    OpenTuiSubscription.onResize(({ width }) => TaskBrowserMessage.Resized({ width })),
    OpenTuiSubscription.shortcuts([
      { key: "tab", shift: false, message: TaskBrowserMessage.SwitchedView({ by: 1 }) },
      { key: "tab", shift: true, message: TaskBrowserMessage.SwitchedView({ by: -1 }) },
      ...Array.from({ length: 9 }, (_, index) => ({
        key: String(index + 1),
        message: TaskBrowserMessage.ChoseView({ index }),
      })),
      { key: "j", shift: true, message: TaskBrowserMessage.ScrolledPreview({ by: previewStep }) },
      { key: "k", shift: true, message: TaskBrowserMessage.ScrolledPreview({ by: -previewStep }) },
      { key: "return", message: TaskBrowserMessage.PressedOpen() },
      { key: "l", message: TaskBrowserMessage.PressedOpen() },
      // Also from inside the command line, which is otherwise left to type in.
      { key: "escape", whileTyping: true, message: TaskBrowserMessage.Escaped() },
      { key: "h", message: TaskBrowserMessage.PressedBack() },
      { key: "p", shift: false, message: TaskBrowserMessage.Placed({ at: "right" }) },
      { key: "p", shift: true, message: TaskBrowserMessage.Placed({ at: "bottom" }) },
      { key: "c", message: TaskBrowserMessage.RequestedCreate() },
      { key: "e", message: TaskBrowserMessage.RequestedEdit() },
      { key: ":", message: TaskBrowserMessage.OpenedCommandLine({ text: "" }) },
      { key: "s", message: TaskBrowserMessage.OpenedCommandLine({ text: "" }) },
      { key: "t", message: TaskBrowserMessage.OpenedCommandLine({ text: "tag " }) },
      { key: "u", message: TaskBrowserMessage.OpenedCommandLine({ text: "untag " }) },
      { key: "q", message: TaskBrowserMessage.RequestedQuit() },
    ]),
  ],
  view: (h, model) => {
    const views = h.props.views;
    const view = views[model.view]!;
    const split = isSplit(model.width, model.placement);
    const below = split && model.placement === "bottom";

    // Keyed by index, so each view is a fresh instance that loads its own tasks.
    const taskView = TaskView(h, {
      key: `view:${model.view}`,
      props: {
        view,
        cursor: model.cursors[model.view] ?? null,
        width: split && !below ? Math.floor(model.width * listShare) : model.width,
        layout: !split ? "alone" : below ? "above" : "beside",
        focused: split || model.screen === "list",
        visible: split || model.screen === "list",
        request: model.request,
        views: views.map((one) => one.name),
        current: model.view,
      },
      onEmit: (event) => {
        switch (event._tag) {
          case "CursorMoved":
            return TaskBrowserMessage.CursorMoved({ id: event.id });
          case "SelectionChanged":
            return TaskBrowserMessage.SelectionChanged({ mode: event.mode, count: event.count });
          case "Noticed":
            return TaskBrowserMessage.Noticed({ notice: event.notice });
          case "Retagged":
            return TaskBrowserMessage.Retagged({ tags: event.tags });
        }
      },
    });

    const preview = PreviewPane(h, {
      key: "preview",
      props: {
        id: model.cursor,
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
              mode: model.mode,
              chosen: model.count,
              views: views.length,
              drop: dropOf(view.status),
              screen: split ? null : model.screen,
            },
          })
        : CommandLine(h, {
            key: "command",
            props: { start: model.commandLine, tags: model.tags },
            onEmit: ({ line }) => TaskBrowserMessage.RanCommand({ line }),
          });

    return h.box
      .style({ flexDirection: "column", flexGrow: 1 })
      .children(
        h.text
          .style({ wrapMode: "none", paddingX: 1, flexShrink: 0 })
          .children(h.b.style({ fg: theme.accent }).children("tatr")),
        h.box
          .style({ flexDirection: below ? "column" : "row", ...fill })
          .children(taskView, split || model.screen === "preview" ? preview : null),
        bottom,
      );
  },
});

/** Switching view starts the new one fresh: its own cursor, no selection, no
 * request left over from the last. */
const switchedTo = (view: number) => ({
  view,
  cursor: null,
  preview: null,
  previewError: null,
  notice: null,
  mode: "normal" as const,
  count: 0,
  request: null,
  tags: [],
});

/** The next request for the view, numbered after the last so it always lands. */
const requested = (last: ViewRequest | null, action: Action): ViewRequest => ({
  seq: (last?.seq ?? 0) + 1,
  action,
});
