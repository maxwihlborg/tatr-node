import { OpenTui, OpenTuiSubscription } from "@effect/ui-opentui";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { complete, Cycle } from "../../lib/command-line.ts";
import { theme } from "../theme.ts";

const CommandLineMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Completed: {},
  Entered: { line: Schema.String },
});
export const CommandLineEvents = UiSchema.TaggedEnum({ Ran: { line: Schema.String } });

/** The `:` line. It owns what is typed and its completion, and hands the
 * finished line up to be run; `escape`, which closes it, stays with the root. */
export const CommandLine = OpenTui.component({
  name: "CommandLine",
  props: Schema.Struct({
    // Opened from `t` or `u` it starts with the command typed.
    start: Schema.String,
    tags: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({ text: Schema.String, cycle: Schema.NullOr(Cycle) }),
  message: CommandLineMessage,
  events: CommandLineEvents,
}).make({
  init: ($) => ({ text: $.props.start, cycle: null }),
  update: {
    Typed: ($, { text }) => $.evolve({ text, cycle: null }),
    Completed: ($) => {
      const next = complete($.model.text, $.props.tags, $.model.cycle);
      return next === null ? $.model : $.evolve({ text: next.text, cycle: next.cycle });
    },
    Entered: ($, { line }) => $.emit(CommandLineEvents.Ran({ line })),
  },
  subscriptions: () => [
    // The input has focus, so the shortcut has to be one that fires while typing.
    OpenTuiSubscription.shortcuts([
      { key: "tab", whileTyping: true, message: CommandLineMessage.Completed() },
    ]),
  ],
  view: (h, model) =>
    h.box.style({ flexDirection: "row", paddingX: 1, flexShrink: 0, height: 1 }).children(
      h.text.style({ fg: theme.text, flexShrink: 0 }).children(":"),
      h.input
        .focused(true)
        .value(model.text)
        .style({
          flexGrow: 1,
          placeholder: "tag x · untag x · priority n · close · open · delete · q",
        })
        .on("input", ({ value }) => CommandLineMessage.Typed({ text: value }))
        .on("enter", ({ value }) => CommandLineMessage.Entered({ line: value })),
    ),
});
