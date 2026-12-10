import { OpenTui, OpenTuiCommand, OpenTuiSubscription } from "@effect/ui-opentui";
import { getTreeSitterClient } from "@opentui/core";
import { TaskDetail, type TaskInfo } from "@tatr-node/contract";
import { Schema } from "effect";
import { Component, UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { fill, previewStep } from "./layout.ts";
import { Preview, PreviewMarkdown, StyleCode } from "./model.ts";

const metaLine = (info: TaskInfo) =>
  [
    `priority ${info.priority}`,
    ...(info.tags.length > 0 ? [info.tags.join(", ")] : []),
    ...(info.closed ? ["closed"] : []),
  ].join("  ·  ");

const PreviewPaneMessage = UiSchema.TaggedEnum({
  Scrolled: { by: Schema.Number },
  Loaded: {},
});

/**
 * The task under the cursor: title, a line of its front matter, its body. It
 * scrolls and styles itself, since a ref only resolves in the component that
 * renders it.
 */
export const PreviewPane = OpenTui.component({
  name: "PreviewPane",
  props: Schema.Struct({
    id: Schema.NullOr(Schema.String),
    detail: Schema.NullOr(TaskDetail),
    error: Schema.NullOr(Schema.String),
    focused: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: PreviewPaneMessage,
}).make({
  // Shown again with a task already loaded, as the narrow layout does.
  init: ($) => ($.props.detail === null ? {} : $.set({}).run(StyleCode.make())),
  // Code is coloured once the markdown holding it has rendered.
  onPropsChange: (props, previous) =>
    props.detail !== null && props.detail !== previous.detail
      ? PreviewPaneMessage.Loaded()
      : undefined,
  update: {
    Scrolled: ($, { by }) =>
      $.run(OpenTuiCommand.scrollBy(Preview, { x: 0, y: by }, () => Component.noop)),
    Loaded: ($) => $.run(StyleCode.make()),
  },
  subscriptions: () => [
    OpenTuiSubscription.shortcuts([
      { key: "j", shift: true, message: PreviewPaneMessage.Scrolled({ by: previewStep }) },
      { key: "k", shift: true, message: PreviewPaneMessage.Scrolled({ by: -previewStep }) },
    ]),
  ],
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
