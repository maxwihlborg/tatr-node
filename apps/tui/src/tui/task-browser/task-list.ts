import { OpenTui, OpenTuiSubscription } from "@effect/ui-opentui";
import { Segments } from "@tatr-node/contract";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { fill } from "./layout.ts";
import { Reveal, Selected, Viewport } from "./model.ts";
import { TaskRow } from "./task-row.ts";
import { ViewTabs } from "./view-tabs.ts";

const TaskListMessage = UiSchema.TaggedEnum({
  ClickedRow: { id: Schema.String },
  Moved: {},
});
export const TaskListEvents = UiSchema.TaggedEnum({ Clicked: { id: Schema.String } });

/** Alone on screen, beside the preview, or above it. */
export const ListLayout = Schema.Literals(["alone", "beside", "above"]);

/** The bordered, scrolling list: every segment's header, then its rows. */
export const TaskList = OpenTui.component({
  name: "TaskList",
  props: Schema.Struct({
    segments: Segments,
    cursor: Schema.NullOr(Schema.String),
    picked: Schema.Array(Schema.String),
    width: Schema.Number,
    // Held at `width` beside the preview; otherwise it takes an even share.
    layout: ListLayout,
    focused: Schema.Boolean,
    visible: Schema.Boolean,
    // The views, shown on the top border.
    views: Schema.Array(Schema.String),
    current: Schema.Number,
  }),
  model: Schema.Struct({}),
  message: TaskListMessage,
  events: TaskListEvents,
}).make({
  init: () => ({}),
  // Anything that moves the cursor's row or resizes the list reveals it again.
  // Run from here because a ref only resolves in the instance that renders it.
  onPropsChange: (props, previous) =>
    props.cursor !== previous.cursor ||
    props.segments !== previous.segments ||
    props.width !== previous.width ||
    props.layout !== previous.layout ||
    props.visible !== previous.visible
      ? TaskListMessage.Moved()
      : undefined,
  update: {
    ClickedRow: ($, { id }) => $.emit(TaskListEvents.Clicked({ id })),
    Moved: ($) => $.run(Reveal.make()),
  },
  subscriptions: () => [OpenTuiSubscription.onResize(() => TaskListMessage.Moved())],
  view: (h) => {
    const { segments, cursor, picked, width, layout, focused, visible, views, current } = h.props;
    const { tasks, unique } = segments;
    const rowWidth = width - 3;
    const chosen = new Set(picked);

    const header = (name: string, count: number) => {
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

    return h.box
      .style({
        flexDirection: "column",
        border: true,
        borderStyle: "rounded",
        borderColor: focused ? theme.borderFocused : theme.border,
        visible,
        ...(layout === "beside" ? { width } : fill),
      })
      .children(
        ViewTabs(h, {
          key: "tabs",
          props: { names: views, current, count: Object.keys(tasks).length, width: width - 4 },
        }),
        h.scrollbox
          .ref(Viewport)
          .style({ flexGrow: 1 })
          .children(
            h.box.style({ flexDirection: "column", flexShrink: 0 }).children(
              ...segments.segments.map((segment) =>
                h.box
                  .key(segment.name)
                  .style({ flexDirection: "column", marginBottom: 1 })
                  .children(
                    header(segment.name, segment.ids.length),
                    ...segment.ids.map((id) => {
                      // The row is wrapped so the cursor's ref is rendered here,
                      // where `Reveal` runs.
                      const row = h.box
                        .key(id)
                        .style({ flexShrink: 0 })
                        .children(
                          TaskRow(h, {
                            key: id,
                            props: {
                              id,
                              info: tasks[id]!,
                              unique: unique[id] ?? id.length,
                              cursor: id === cursor,
                              picked: chosen.has(id),
                              width: rowWidth,
                            },
                            onEmit: () => TaskListMessage.ClickedRow({ id }),
                          }),
                        );
                      return id === cursor ? row.ref(Selected) : row;
                    }),
                  ),
              ),
            ),
          ),
      );
  },
});
