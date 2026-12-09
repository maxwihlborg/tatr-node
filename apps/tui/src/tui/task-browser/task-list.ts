import { OpenTui } from "@effect/ui-opentui";
import { Segments } from "@tatr-node/contract";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { fill } from "./layout.ts";
import { Viewport } from "./model.ts";
import { TaskRow } from "./task-row.ts";

const TaskListMessage = UiSchema.TaggedEnum({ ClickedRow: { id: Schema.String } });
export const TaskListEvents = UiSchema.TaggedEnum({ Clicked: { id: Schema.String } });

/** The bordered, scrolling list: every segment's header, then its rows. */
export const TaskList = OpenTui.component({
  name: "TaskList",
  props: Schema.Struct({
    segments: Segments,
    cursor: Schema.NullOr(Schema.String),
    picked: Schema.Array(Schema.String),
    width: Schema.Number,
    // Held at `width` beside the preview; otherwise it takes an even share.
    fixed: Schema.Boolean,
    focused: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: TaskListMessage,
  events: TaskListEvents,
}).make({
  init: () => ({}),
  update: {
    ClickedRow: ($, { id }) => $.emit(TaskListEvents.Clicked({ id })),
  },
  view: (h) => {
    const { segments, cursor, picked, width, fixed, focused } = h.props;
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
        ...(fixed ? { width } : fill),
      })
      .title(" Tasks ")
      .children(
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
                    ...segment.ids.map((id) =>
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
                    ),
                  ),
              ),
            ),
          ),
      );
  },
});
