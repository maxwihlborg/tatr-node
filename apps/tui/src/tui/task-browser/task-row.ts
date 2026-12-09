import { OpenTui } from "@effect/ui-opentui";
import { TaskInfo } from "@tatr-node/contract";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { Selected } from "./model.ts";

const TaskRowMessage = UiSchema.TaggedEnum({ Pressed: {} });
export const TaskRowEvents = UiSchema.TaggedEnum({ Clicked: {} });

/** One task in the list. Its own component, so moving the cursor redraws the
 * two rows whose props changed rather than all of them. */
export const TaskRow = OpenTui.component({
  name: "TaskRow",
  props: Schema.Struct({
    id: Schema.String,
    info: TaskInfo,
    // Trailing characters that name the task, highlighted as `tatr ls` does.
    unique: Schema.Number,
    cursor: Schema.Boolean,
    picked: Schema.Boolean,
    // Columns inside the list's border and the cursor marker.
    width: Schema.Number,
  }),
  model: Schema.Struct({}),
  message: TaskRowMessage,
  events: TaskRowEvents,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.emit(TaskRowEvents.Clicked()),
  },
  view: (h) => {
    const { id, info, unique, cursor, picked, width } = h.props;
    const muted = cursor ? theme.text : theme.muted;
    const cut = Math.max(0, id.length - unique);
    // Marker, priority, id and the spaces between take a fixed width.
    const fixed = 1 + 3 + 1 + id.length + 2;
    const tags = info.tags.length > 0 ? `  ${info.tags.join(" ")} ` : "";
    // Tags give way before the title gets squeezed below ~12 columns.
    const showTags = width - fixed - tags.length >= Math.min(12, info.title.length);

    // A box rather than one text, so the cursor's background spans the pane:
    // the title takes what is left and pushes the tags to the edge.
    const box = h.box
      .on("mousedown", TaskRowMessage.Pressed())
      .style({
        flexDirection: "row",
        flexShrink: 0,
        backgroundColor: cursor ? theme.selectedBg : "transparent",
      })
      .children(
        h.text
          .style({ wrapMode: "none", flexShrink: 0 })
          .children(
            h.span.style({ fg: cursor ? theme.text : theme.accent }).children(cursor ? "▌" : " "),
            h.span.style({ fg: muted }).children(String(info.priority).padStart(3)),
            " ",
            h.span.style({ fg: muted }).children(id.slice(0, cut)),
            h.b.style({ fg: theme.unique }).children(id.slice(cut)),
            "  ",
          ),
        h.text
          .style({
            fg: picked ? theme.picked : theme.text,
            wrapMode: "none",
            truncate: true,
            flexGrow: 1,
            flexShrink: 1,
          })
          .children(cursor ? h.b(info.title) : info.title),
        showTags
          ? h.text.style({ fg: muted, wrapMode: "none", flexShrink: 0 }).children(tags)
          : null,
      );

    return cursor ? box.ref(Selected) : box;
  },
});
