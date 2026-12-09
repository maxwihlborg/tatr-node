import { SegmentDef } from "@tatr-node/contract";
import { Effect, Schema } from "effect";

/** Where the preview sits beside the list when there is room for both. */
export const PreviewPlacement = Schema.Literals(["hidden", "right", "bottom"]);
export type PreviewPlacement = typeof PreviewPlacement.Type;

/** The `tui` section of `tatr.config.yaml`. Without one, every open task is a
 * single segment. */
export const TuiConfig = Schema.Struct({
  segments: Schema.Array(SegmentDef).pipe(
    Schema.withDecodingDefault(Effect.sync(() => [{ name: "Tasks" }])),
  ),
  preview: PreviewPlacement.pipe(Schema.withDecodingDefault(Effect.succeed("right"))),
});
