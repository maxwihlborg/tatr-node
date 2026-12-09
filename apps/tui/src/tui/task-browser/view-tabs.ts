import { OpenTui } from "@effect/ui-opentui";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";

/**
 * The views, laid over the list's top border where a title would sit:
 * ` [1] Tasks 3 · [2] Done `, the current one with its count. A box title is one
 * plain string, which could not set the current view apart.
 */
export const ViewTabs = OpenTui.component({
  name: "ViewTabs",
  props: Schema.Struct({
    names: Schema.Array(Schema.String),
    current: Schema.Number,
    count: Schema.Number,
    // The border's width, less its corners, so a long bar is cut rather than
    // running past them.
    width: Schema.Number,
  }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { names, current, count, width } = h.props;

    const tab = (name: string, index: number) => {
      const label = names.length === 1 ? name : `[${index + 1}] ${name}`;
      return index === current
        ? [
            h.b.style({ fg: theme.accent }).children(label),
            h.span.style({ fg: theme.muted }).children(` ${count}`),
          ]
        : [h.span.style({ fg: theme.muted }).children(label)];
    };

    return h.text
      .style({
        position: "absolute",
        // Opaque, or the border shows through the spaces.
        bg: theme.background,
        top: -1,
        left: 1,
        maxWidth: Math.max(0, width),
        zIndex: 1,
        wrapMode: "none",
        truncate: true,
      })
      .children(
        h.span(" "),
        ...names.flatMap((name, index) =>
          index === 0
            ? tab(name, index)
            : [h.span.style({ fg: theme.muted }).children(" · "), ...tab(name, index)],
        ),
        h.span(" "),
      );
  },
});
