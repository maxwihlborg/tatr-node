import { ViewDef } from "@tatr-node/contract";
import { Effect, Schema } from "effect";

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
