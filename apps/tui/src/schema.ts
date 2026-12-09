import { SegmentDef } from "@tatr-node/contract";
import { Effect, Schema } from "effect";

/** The `tui` section of `tatr.config.yaml`. Without one, every open task is a
 * single segment. */
export const TuiConfig = Schema.Struct({
  segments: Schema.Array(SegmentDef).pipe(
    Schema.withDecodingDefault(Effect.sync(() => [{ name: "Tasks" }])),
  ),
});
