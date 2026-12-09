import { TaskTag } from "@tatr-node/contract";
import { Effect, Schema } from "effect";

import { fromYamlString, omitDefault, toCommaSeparated } from "./lib/schema.ts";

export const TaskTagArray = toCommaSeparated(TaskTag);

export class TaskInfo extends Schema.Opaque<TaskInfo>()(
  Schema.StructWithRest(
    Schema.Struct({
      title: Schema.String,
      priority: Schema.Int.pipe(Schema.withDecodingDefault(Effect.succeed(50))),
      tags: TaskTagArray.pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
        omitDefault((tags: ReadonlyArray<string>) => tags.length === 0),
      ),
      closed: Schema.Boolean.pipe(
        Schema.withDecodingDefault(Effect.succeed(false)),
        omitDefault((closed: boolean) => !closed),
      ),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
) {
  static decodeYaml = Schema.decodeEffect(fromYamlString(this));
  static encodeYaml = Schema.encodeEffect(fromYamlString(this));
}

/** A task as listed: its front matter and when it was last touched. Where it
 * is kept is the repo's business, so there is no path here. */
export class Task extends Schema.Opaque<Task>()(
  Schema.Struct({
    id: Schema.String,
    info: TaskInfo,
    stat: Schema.Struct({
      mtime: Schema.OptionFromNullOr(Schema.Date),
      atime: Schema.OptionFromNullOr(Schema.Date),
      birthtime: Schema.OptionFromNullOr(Schema.Date),
      size: Schema.BigInt,
    }),
  }),
) {
  static encode = Schema.encodeEffect(this);
  static decode = Schema.decodeEffect(this);
}

export class TaskWithBody extends Schema.Opaque<TaskWithBody>()(
  Schema.Struct({
    id: Schema.String,
    info: TaskInfo,
    body: Schema.String,
  }),
) {
  static encode = Schema.encodeEffect(this);
  static decode = Schema.decodeEffect(this);
}
