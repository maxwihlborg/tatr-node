import { Effect, type Option, Schema, SchemaTransformation } from "effect";

/** The same charset the query DSL reads after its `.`, `:` or `@`, so a tag that
 * lands here is one a query can name. Checked past the trim and the lowercase,
 * which is why casing and padding still pass. */
export const TaskTag = Schema.String.pipe(
  Schema.decodeTo(Schema.Trim, SchemaTransformation.toLowerCase()),
  Schema.check(
    Schema.isPattern(/^[a-z0-9_-]+$/, {
      expected: "a tag of a-z, 0-9, '-' and '_'",
    }),
  ),
);

/** Front matter as it crosses the wire: the decoded shape, not the file's
 * spelling of it, so tags are a list rather than a comma joined string. */
export class TaskInfo extends Schema.Opaque<TaskInfo>()(
  Schema.Struct({
    title: Schema.String,
    priority: Schema.Int,
    tags: Schema.Array(TaskTag),
    closed: Schema.Boolean,
  }),
) {}

export class TaskSummary extends Schema.Opaque<TaskSummary>()(
  Schema.Struct({
    id: Schema.String,
    info: TaskInfo,
  }),
) {}

export class TaskDetail extends Schema.Opaque<TaskDetail>()(
  Schema.Struct({
    id: Schema.String,
    info: TaskInfo,
    body: Schema.String,
  }),
) {}

/** Which tasks to take by their `closed` front matter, as `ls --status` reads it. */
export const TaskStatus = Schema.Literals(["open", "closed", "all"]);
export type TaskStatus = typeof TaskStatus.Type;

/** A named query. Without `match` it takes every task its status allows; its own
 * `status` overrides the view's rather than narrowing it. Spelled the way a
 * front end's config writes it, so one schema reads both. */
export const SegmentDef = Schema.Struct({
  name: Schema.String,
  match: Schema.OptionFromOptionalNullOr(Schema.String),
  status: Schema.OptionFromOptionalNullOr(TaskStatus),
});
export type SegmentDef = typeof SegmentDef.Type;

/** Which tasks to show, by `filter` and `status`, and how to group them, as a
 * config writes it: `except` names the views whose tasks this one leaves out. */
export const ViewDef = Schema.Struct({
  name: Schema.String,
  filter: Schema.OptionFromOptionalNullOr(Schema.String),
  status: TaskStatus.pipe(Schema.withDecodingDefault(Effect.succeed("all" as const))),
  sections: Schema.Array(SegmentDef).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  except: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type ViewDef = typeof ViewDef.Type;

/** A view as it crosses the wire, its `except` resolved into the views it names,
 * so the cli can tell whether they would show a task. */
export interface ViewQuery {
  readonly name: string;
  readonly filter: Option.Option<string>;
  readonly status: TaskStatus;
  readonly sections: ReadonlyArray<SegmentDef>;
  readonly except: ReadonlyArray<ViewQuery>;
}

export interface ViewQueryEncoded {
  readonly name: string;
  readonly filter: string | null;
  readonly status: TaskStatus;
  readonly sections: ReadonlyArray<typeof SegmentDef.Encoded>;
  readonly except: ReadonlyArray<ViewQueryEncoded>;
}

export const ViewQuery = Schema.Struct({
  name: Schema.String,
  filter: Schema.OptionFromNullOr(Schema.String),
  status: TaskStatus,
  sections: Schema.Array(SegmentDef),
  except: Schema.Array(Schema.suspend((): Schema.Codec<ViewQuery, ViewQueryEncoded> => ViewQuery)),
});

/** Each task lands in the first segment that takes it, and one taken by none is
 * left out. Keyed by id, so a later patch of it touches one entry rather than
 * shifting every row after it. */
export class Segments extends Schema.Opaque<Segments>()(
  Schema.Struct({
    tasks: Schema.Record(Schema.String, TaskInfo),
    /** How many trailing characters name each id among every task in the
     * repo, closed ones included, the way `tatr ls` highlights them. */
    unique: Schema.Record(Schema.String, Schema.Int),
    segments: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        ids: Schema.Array(Schema.String),
      }),
    ),
  }),
) {}

export class TaskChange extends Schema.Opaque<TaskChange>()(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.Literals(["changed", "removed"]),
  }),
) {}
