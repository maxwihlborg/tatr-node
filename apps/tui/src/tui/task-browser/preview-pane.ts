import { OpenTui } from "@effect/ui-opentui";
import { getTreeSitterClient } from "@opentui/core";
import { TaskDetail, type TaskInfo } from "@tatr-node/contract";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { fill } from "./layout.ts";
import { Preview, PreviewMarkdown } from "./model.ts";

const metaLine = (info: TaskInfo) =>
  [
    `priority ${info.priority}`,
    ...(info.tags.length > 0 ? [info.tags.join(", ")] : []),
    ...(info.closed ? ["closed"] : []),
  ].join("  ·  ");

/** The task under the cursor: title, a line of its front matter, its body. */
export const PreviewPane = OpenTui.component({
  name: "PreviewPane",
  props: Schema.Struct({
    id: Schema.NullOr(Schema.String),
    detail: Schema.NullOr(TaskDetail),
    error: Schema.NullOr(Schema.String),
    focused: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { id, detail, error, focused } = h.props;

    const body = (detail: TaskDetail) => [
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

    return h.box
      .style({
        flexDirection: "column",
        border: true,
        borderStyle: "rounded",
        borderColor: focused ? theme.borderFocused : theme.border,
        ...fill,
      })
      .title(id === null ? " Preview " : ` ${id} `)
      .children(
        // Keyed by task, so each task's preview starts scrolled to the top.
        h.scrollbox
          .key(`preview:${id ?? ""}`)
          .ref(Preview)
          .style({ flexGrow: 1 })
          .children(
            h.box
              .style({ flexDirection: "column", flexShrink: 0, paddingX: 1 })
              .children(
                ...(id === null
                  ? [h.text.style({ fg: theme.muted }).children("No task selected")]
                  : error !== null
                    ? [h.text.style({ fg: theme.muted }).children(error)]
                    : detail === null
                      ? [h.text.style({ fg: theme.muted }).children("Loading…")]
                      : body(detail)),
              ),
          ),
      );
  },
});
