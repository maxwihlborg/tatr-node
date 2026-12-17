import { OpenTui, OpenTuiSubscription } from "@effect/ui-opentui";
import { Segments, ViewQuery } from "@tatr-node/contract";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import {
  afterRemoving,
  count,
  dropOf,
  ordered,
  selection,
  tagsOf,
  target,
  targets,
} from "../../lib/browse.ts";
import {
  ApplyChange,
  LoadView,
  Notice,
  RemoveTasks,
  SelectionMode,
  TaskViewMessage,
  ViewRequest,
} from "./model.ts";
import { ListLayout, TaskList } from "./task-list.ts";

export const TaskViewEvents = UiSchema.TaggedEnum({
  CursorMoved: { id: Schema.NullOr(Schema.String) },
  SelectionChanged: { mode: SelectionMode, count: Schema.Number },
  Noticed: { notice: Notice },
  // Every tag in the view, for the command line to complete.
  Retagged: { tags: Schema.Array(Schema.String) },
});

const empty = Segments.make({ tasks: {}, unique: {}, segments: [] });

interface ViewState {
  readonly segments: Segments | null;
  readonly selectedId: string | null;
  readonly anchor: string | null;
  readonly marked: ReadonlyArray<string>;
}

const loaded = (state: ViewState) => ({ ...state, segments: state.segments ?? empty });

/** What the footer shows of a view's selection, for the state it ends up in. */
const selectionOf = (state: ViewState) => {
  const size = selection(loaded(state)).size;
  return TaskViewEvents.SelectionChanged({
    mode: state.anchor !== null ? "visual" : size > 0 ? "select" : "normal",
    count: size,
  });
};

/**
 * One view's tasks: its segments, the cursor, the selection and the keys that
 * move them. The browser around it owns the preview and the command line, asks
 * through the `request` prop, and hears back through events.
 */
export const TaskView = OpenTui.component({
  name: "TaskView",
  props: Schema.Struct({
    view: ViewQuery,
    // Where the cursor was when this view was last shown.
    cursor: Schema.NullOr(Schema.String),
    width: Schema.Number,
    layout: ListLayout,
    focused: Schema.Boolean,
    // Hidden rather than unmounted behind the narrow preview, keeping its state.
    visible: Schema.Boolean,
    request: Schema.NullOr(ViewRequest),
    views: Schema.Array(Schema.String),
    current: Schema.Number,
  }),
  model: Schema.Struct({
    segments: Schema.NullOr(Segments),
    selectedId: Schema.NullOr(Schema.String),
    anchor: Schema.NullOr(Schema.String),
    marked: Schema.Array(Schema.String),
  }),
  message: TaskViewMessage,
  events: TaskViewEvents,
}).make({
  init: ($) =>
    $.set({ segments: null, selectedId: $.props.cursor, anchor: null, marked: [] }).run(
      LoadView.make({ view: $.props.view, select: null }),
    ),
  onPropsChange: (props, previous) =>
    props.request !== null && props.request.seq !== previous.request?.seq
      ? TaskViewMessage.Requested({ request: props.request })
      : undefined,
  update: {
    // The cursor stays where it was if that task is still here, else the first.
    Loaded: ($, { segments, select }) => {
      const all = new Set(ordered(segments));
      const here = (id: string | null) => (id !== null && all.has(id) ? id : null);
      const next = {
        segments,
        selectedId: here(select) ?? here($.model.selectedId) ?? ordered(segments)[0] ?? null,
        anchor: here($.model.anchor),
        marked: $.model.marked.filter((id) => all.has(id)),
      };
      return $.evolve(next).emit(
        TaskViewEvents.CursorMoved({ id: next.selectedId }),
        selectionOf(next),
        TaskViewEvents.Retagged({ tags: tagsOf(segments) }),
      );
    },
    Moved: ($, { to }) => {
      if ($.model.segments === null) return $.model;
      const id = target($.model.segments, $.model.selectedId, to);
      if (id === null || id === $.model.selectedId) return $.model;
      return $.evolve({ selectedId: id }).emit(
        TaskViewEvents.CursorMoved({ id }),
        selectionOf({ ...$.model, selectedId: id }),
      );
    },
    Clicked: ($, { id }) =>
      id === $.model.selectedId
        ? $.model
        : $.evolve({ selectedId: id }).emit(
            TaskViewEvents.CursorMoved({ id }),
            selectionOf({ ...$.model, selectedId: id }),
          ),
    // A second `v` leaves visual mode but keeps the range, folded into the
    // marked tasks, so `space` can go on adding to it; `escape` is what clears.
    ToggledVisual: ($) => {
      const next =
        $.model.anchor === null
          ? { anchor: $.model.selectedId }
          : { anchor: null, marked: [...selection(loaded($.model))] };
      return $.evolve(next).emit(selectionOf({ ...$.model, ...next }));
    },
    // Toggles like `space`: a segment already selected in full is let go. Any
    // open range is folded in first, as a second `v` would.
    SelectedSegment: ($) => {
      const segment = $.model.segments?.segments.find((one) =>
        one.ids.includes($.model.selectedId ?? ""),
      );
      if (segment === undefined) return $.model;

      const chosen = selection(loaded($.model));
      const marked = segment.ids.every((id) => chosen.has(id))
        ? [...chosen].filter((id) => !segment.ids.includes(id))
        : [...new Set([...chosen, ...segment.ids])];

      return $.evolve({ anchor: null, marked }).emit(
        selectionOf({ ...$.model, anchor: null, marked }),
      );
    },
    ToggledMark: ($) => {
      const id = $.model.selectedId;
      if (id === null) return $.model;
      const marked = $.model.marked.includes(id)
        ? $.model.marked.filter((one) => one !== id)
        : [...$.model.marked, id];
      return $.evolve({ marked }).emit(selectionOf({ ...$.model, marked }));
    },
    RequestedDrop: ($) => {
      const ids = targets(loaded($.model));
      const view = $.props.view;
      if (ids.length === 0) return $.model;

      switch (dropOf(view.status)) {
        case "delete":
          return $.run(RemoveTasks.make({ view, ids }));
        case "close":
          return $.run(
            ApplyChange.make({ view, ids, closed: true, done: `Closed ${count(ids.length)}` }),
          );
        case "reopen":
          return $.run(
            ApplyChange.make({ view, ids, closed: false, done: `Reopened ${count(ids.length)}` }),
          );
      }
    },
    Requested: ($, { request }) => {
      const { action } = request;
      const ids = targets(loaded($.model));

      switch (action._tag) {
        case "Reload":
          return $.run(LoadView.make({ view: $.props.view, select: action.select }));
        case "Clear":
          return $.evolve({ anchor: null, marked: [] }).emit(
            selectionOf({ ...$.model, anchor: null, marked: [] }),
          );
        case "Delete":
          return ids.length === 0 ? $.model : $.run(RemoveTasks.make({ view: $.props.view, ids }));
        case "Apply": {
          const { _tag, done, ...patch } = action;
          return ids.length === 0
            ? $.model
            : $.run(
                ApplyChange.make({
                  view: $.props.view,
                  ids,
                  ...patch,
                  done: `${done} ${count(ids.length)}`,
                }),
              );
        }
      }
    },
    // The cursor moves on to the first task after the removed ones.
    Removed: ($, { removed, segments }) => {
      const id = afterRemoving($.model.segments ?? empty, segments, removed);
      const next = { segments, selectedId: id, anchor: null, marked: [] };
      return $.evolve(next).emit(
        TaskViewEvents.CursorMoved({ id }),
        selectionOf(next),
        TaskViewEvents.Retagged({ tags: tagsOf(segments) }),
        TaskViewEvents.Noticed({
          notice: { text: `Removed ${count(removed.length)}`, error: false },
        }),
      );
    },
    // A change can take the cursor's task out of the view, as closing one in
    // a view of open tasks does; the cursor then moves on as after a removal.
    Applied: ($, { segments, done }) => {
      const cursor = $.model.selectedId;
      const id =
        cursor !== null && ordered(segments).includes(cursor)
          ? cursor
          : afterRemoving($.model.segments ?? empty, segments, cursor === null ? [] : [cursor]);
      const next = { segments, selectedId: id, anchor: null, marked: [] };
      return $.evolve(next).emit(
        TaskViewEvents.CursorMoved({ id }),
        selectionOf(next),
        TaskViewEvents.Retagged({ tags: tagsOf(segments) }),
        TaskViewEvents.Noticed({ notice: { text: done, error: false } }),
      );
    },
    Failed: ($, { message }) =>
      $.emit(TaskViewEvents.Noticed({ notice: { text: message, error: true } })),
  },
  subscriptions: () => [
    OpenTuiSubscription.shortcuts([
      { key: "j", shift: false, message: TaskViewMessage.Moved({ to: "next" }) },
      { key: "down", message: TaskViewMessage.Moved({ to: "next" }) },
      { key: "k", shift: false, message: TaskViewMessage.Moved({ to: "previous" }) },
      { key: "up", message: TaskViewMessage.Moved({ to: "previous" }) },
      { key: "g", shift: false, message: TaskViewMessage.Moved({ to: "first" }) },
      { key: "g", shift: true, message: TaskViewMessage.Moved({ to: "last" }) },
      { key: "]", message: TaskViewMessage.Moved({ to: "nextSegment" }) },
      { key: "[", message: TaskViewMessage.Moved({ to: "previousSegment" }) },
      { key: "}", message: TaskViewMessage.Moved({ to: "nextSegment" }) },
      { key: "{", message: TaskViewMessage.Moved({ to: "previousSegment" }) },
      { key: "l", shift: false, message: TaskViewMessage.Moved({ to: "nextSegment" }) },
      { key: "h", shift: false, message: TaskViewMessage.Moved({ to: "previousSegment" }) },
      { key: "v", shift: false, message: TaskViewMessage.ToggledVisual() },
      { key: "v", shift: true, message: TaskViewMessage.SelectedSegment() },
      { key: "space", message: TaskViewMessage.ToggledMark() },
      { key: "d", message: TaskViewMessage.RequestedDrop() },
    ]),
  ],
  view: (h, model) =>
    TaskList(h, {
      key: "list",
      props: {
        segments: model.segments ?? empty,
        cursor: model.selectedId,
        picked: [...selection(loaded(model))],
        width: h.props.width,
        layout: h.props.layout,
        focused: h.props.focused,
        visible: h.props.visible,
        views: h.props.views,
        current: h.props.current,
      },
      onEmit: ({ id }) => TaskViewMessage.Clicked({ id }),
    }),
});
