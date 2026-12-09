import { ViewDef } from "@tatr-node/contract";
import { Effect, Option, Schema } from "effect";

/** Where the preview sits beside the list when there is room for both. */
export const PreviewPlacement = Schema.Literals(["hidden", "right", "bottom"]);
export type PreviewPlacement = typeof PreviewPlacement.Type;

/** The `tui` section of `tatr.config.yaml`. Without `views`, every open task
 * is one list. */
export const TuiConfig = Schema.Struct({
  views: Schema.Array(ViewDef).pipe(
    Schema.withDecodingDefault(Effect.sync(() => [{ name: "Tasks", status: "open" as const }])),
  ),
  preview: PreviewPlacement.pipe(Schema.withDecodingDefault(Effect.succeed("right"))),
});
export type TuiConfig = typeof TuiConfig.Type;

/** The views to switch between, a view without sections as one list of its
 * own name. */
export const viewsOf = (config: TuiConfig): ReadonlyArray<ViewDef> =>
  config.views.map((view) =>
    view.sections.length > 0
      ? view
      : { ...view, sections: [{ name: view.name, match: Option.none(), status: Option.none() }] },
  );
