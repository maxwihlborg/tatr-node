import { OpenTui } from "@effect/ui-opentui";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { theme } from "../theme.ts";
import { Notice, SelectionMode } from "./model.ts";

/** The bottom line: the last notice, then what the keys do in the current mode. */
export const Footer = OpenTui.component({
  name: "Footer",
  props: Schema.Struct({
    notice: Schema.NullOr(Notice),
    // `visual` while a `v` range is open, `select` once something is kept.
    mode: SelectionMode,
    chosen: Schema.Number,
    // More than one view adds the hint for switching between them.
    views: Schema.Number,
    // What `d` does in the current view.
    drop: Schema.Literals(["close", "reopen", "delete"]),
    // Only the narrow layout switches screens, so only it hints at `enter`.
    screen: Schema.NullOr(Schema.Literals(["list", "preview"])),
  }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { notice, mode, chosen, views, drop, screen } = h.props;

    const hint = (key: string, label: string) => [
      h.span.style({ fg: theme.text }).children(key),
      h.span.style({ fg: theme.muted }).children(` ${label}  `),
    ];

    return h.text
      .style({ wrapMode: "none", truncate: true, paddingX: 1, flexShrink: 0 })
      .children(
        ...(notice === null
          ? []
          : [
              h.span
                .style({ fg: notice.error ? theme.error : theme.muted })
                .children(`${notice.text.split("\n")[0]}  `),
            ]),
        ...(mode !== "normal"
          ? [
              h.b.style({ fg: theme.picked }).children(mode === "visual" ? "VISUAL" : "SELECT"),
              h.span.style({ fg: theme.muted }).children(` ${chosen}  `),
              ...hint("d", drop),
              ...hint(":", "command"),
              ...hint("esc", "clear"),
            ]
          : [
              ...hint("j/k", "move"),
              ...hint("d", drop),
              ...(views > 1 ? hint("tab", "view") : []),
              ...hint("[/]", "segment"),
              ...hint("J/K", "scroll preview"),
              ...hint("p/P", "preview"),
              ...hint("v/V/space", "select"),
              ...hint("c", "new"),
              ...hint("e", "edit"),
              ...hint(":", "command"),
              ...(screen === null
                ? []
                : screen === "list"
                  ? hint("enter", "open")
                  : hint("esc", "back")),
              ...hint("q", "quit"),
            ]),
      );
  },
});
