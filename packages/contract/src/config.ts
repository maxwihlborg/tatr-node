import { Schema } from "effect";

/** `tatr.config.yaml` as the cli decoded it, as plain data, plus every key the
 * cli does not know, so a front end can read a section of its own. */
export const RepoConfig = Schema.StructWithRest(
  Schema.Struct({
    taskDir: Schema.String,
    formatter: Schema.optionalKey(Schema.Literals(["oxfmt", "prettier", "dprint"])),
    order: Schema.Array(Schema.String),
    markers: Schema.Record(Schema.String, Schema.Array(Schema.String)),
    autoTags: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
export type RepoConfig = typeof RepoConfig.Type;
