import { Schema } from "effect";

/** A canonical id with no file behind it. Suffixes never reach the wire, so
 * there are no candidates to offer. */
export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()("TaskNotFound", {
  id: Schema.String,
}) {
  override get message() {
    return `No task with id ${this.id} found`;
  }
}

export const TaskParseErrorReason = Schema.TaggedUnion({
  YamlParseError: { cause: Schema.Defect() },
  PlatformError: { cause: Schema.Defect() },
  Invalid: { message: Schema.String },
});
export type TaskParseErrorReason = typeof TaskParseErrorReason.Type;

function causeMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

export class TaskParseError extends Schema.TaggedError<TaskParseError>()("TaskParseError", {
  file: Schema.String,
  reason: TaskParseErrorReason,
}) {
  override get message() {
    return `${this.file}: ${TaskParseErrorReason.match(this.reason, {
      Invalid: (reason) => reason.message,
      YamlParseError: (reason) => causeMessage(reason.cause),
      PlatformError: (reason) => causeMessage(reason.cause),
    })}`;
  }
}

/** The write side of `TaskParseError`: front matter that will not encode, or a
 * file that could not be written. */
export class TaskWriteError extends Schema.TaggedError<TaskWriteError>()("TaskWriteError", {
  file: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message() {
    return `${this.file}: ${causeMessage(this.cause)}`;
  }
}

export const ConfigErrorReason = Schema.TaggedUnion({
  AlreadyExist: { path: Schema.String },
  Invalid: { path: Schema.String, cause: Schema.String },
  NotFound: { name: Schema.String },
  TaskDirNotFound: { path: Schema.String },
  Unwritable: { path: Schema.String, cause: Schema.String },
});
export type ConfigErrorReason = typeof ConfigErrorReason.Type;

export class ConfigError extends Schema.TaggedError<ConfigError>()("ConfigError", {
  reason: ConfigErrorReason,
}) {
  override get message() {
    return ConfigErrorReason.match(this.reason, {
      NotFound: ({ name }) => `No '${name}' found here or in any parent directory`,
      Invalid: ({ path, cause }) => `${path} is not a valid config\n\n${cause}\n`,
      AlreadyExist: ({ path }) => `${path} already exists, pass --force to overwrite it`,
      TaskDirNotFound: ({ path }) => `Task dir ${path} is not a directory, run 'tatr init' first`,
      Unwritable: ({ path, cause }) => `${path} could not be written\n\n${cause}\n`,
    });
  }
}

export class InvalidQuery extends Schema.TaggedError<InvalidQuery>()("InvalidQuery", {
  query: Schema.String,
  message: Schema.String,
  // The view the query came from, which may be one another view excepts.
  view: Schema.optionalKey(Schema.String),
  segment: Schema.optionalKey(Schema.String),
}) {}
