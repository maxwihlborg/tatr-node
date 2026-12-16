import { TaskWriteError } from "@tatr-node/contract";
import { Data, Effect, Option, pipe, Stream } from "effect";

import { matchingIds } from "../lib/abbrev.ts";
import * as Codec from "../lib/codec.ts";
import { normalizeCrock32 } from "../lib/schema.ts";
import { Task, TaskInfo, TaskWithBody } from "../schema.ts";
import type { Repo } from "./primitives.ts";

export type { Repo, TaskStat } from "./primitives.ts";
export { make } from "./primitives.ts";
export { memory } from "./memory.ts";

export class TaskAlreadyExistError extends Data.TaggedError("TaskAlreadyExistError")<{
  readonly id: string;
}> {}

export class TaskIdError extends Data.TaggedError("TaskIdError")<{
  readonly id: string;
  readonly candidates: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}> {
  override get message() {
    if (this.candidates.length === 0) {
      return `No task with id ${this.id} found!`;
    }
    return [
      `${this.id} is ambiguous, it could be any of:`,
      ...this.candidates.map((n) => `  ${n.id}: ${n.title}`),
    ].join("\n");
  }
}

export class TaskError extends Data.TaggedError("TaskError")<{
  readonly file: string;
  readonly cause: unknown;
}> {}

/** Every task id, closed ones included. */
export function ids(self: Repo) {
  return Stream.runCollect(self.ids);
}

/**
 * A task's front matter, read no further than the closing fence, and when it
 * was touched. One whose front matter does not decode reads as a broken
 * placeholder rather than failing, so one bad task lists loudly instead of
 * breaking a listing.
 */
export function readTask(self: Repo, id: string): Effect.Effect<Task, TaskError> {
  return Effect.gen(function* () {
    const stat = yield* self.stat(id);
    const info = yield* pipe(
      self.read(id),
      Stream.decodeText(),
      Stream.splitLines,
      Codec.frontMatter,
      Effect.flatMap(TaskInfo.decodeYaml),
      Effect.catchTag("NoSuchElementError", () =>
        Effect.succeed(Codec.broken("MISSING FRONTMATTER")),
      ),
      Effect.catchTag("SchemaError", () => Effect.succeed(Codec.broken("INVALID FRONTMATTER"))),
      Effect.tapErrorTag("PlatformError", (err) =>
        Effect.logError(`${self.describe(id)}: ${err.message}`),
      ),
    );

    return Task.make({ id, info, stat });
  }).pipe(Effect.catch((cause) => new TaskError({ file: self.describe(id), cause })));
}

/** Every task, front matter only. One that cannot be read at all is left out. */
export function list(self: Repo) {
  return self.ids.pipe(Stream.filterMapEffect((id) => Effect.result(readTask(self, id))));
}

/** A task's front matter and body, the body as written. */
export function read(self: Repo, id: string) {
  return Effect.map(Codec.parseFull(self.describe(id), self.read(id)), ({ info, body }) =>
    TaskWithBody.make({ id, info, body }),
  );
}

/**
 * An id as typed, which may be any suffix long enough to name one task.
 * Closed tasks count, or closing one would quietly hand its abbreviation to
 * something else. Several matches, or none, are a `TaskIdError` carrying the
 * candidates, for a front end that can ask which was meant.
 */
export const resolve = Effect.fnUntraced(function* (self: Repo, input: string) {
  if (normalizeCrock32(input) === input && (yield* self.exists(input))) {
    return input;
  }

  const matches = matchingIds(yield* ids(self), input);

  if (matches.length === 1) {
    return matches[0]!;
  }

  return yield* new TaskIdError({
    id: input,
    candidates: yield* Effect.forEach(matches, (id) =>
      Effect.map(readTask(self, id), (task) => ({ id, title: task.info.title })),
    ),
  });
});

function store(self: Repo, id: string, text: string) {
  return self
    .format(id, text)
    .pipe(
      Effect.flatMap((formatted) =>
        Effect.mapError(
          self.write(id, formatted),
          (cause) => new TaskWriteError({ file: self.describe(id), cause }),
        ),
      ),
    );
}

/** A new task under an id the caller minted. */
export const create = Effect.fnUntraced(function* (
  self: Repo,
  id: string,
  fields: Codec.TaskFields,
) {
  if (yield* self.exists(id)) {
    return yield* new TaskAlreadyExistError({ id });
  }

  yield* Codec.encodeNew(self.describe(id), fields).pipe(
    Effect.flatMap((text) => store(self, id, text)),
  );

  return yield* readTask(self, id);
});

/**
 * A task rewritten as a whole. The body is handed over exactly as `read` gave
 * it, leading newline and all, so an update that leaves it alone writes the
 * task back byte for byte.
 */
export const update = Effect.fnUntraced(function* (
  self: Repo,
  id: string,
  change: (task: TaskWithBody) => { info: TaskInfo; body: string },
) {
  const next = change(yield* read(self, id));

  yield* Codec.encode(self.describe(id), next.info, next.body).pipe(
    Effect.flatMap((text) => store(self, id, text)),
  );
});

/**
 * Many tasks rewritten, all or none: every one is read before any is written,
 * so one missing or broken changes nothing. The formatter runs once over the
 * written files rather than once per task, which means one that fails leaves
 * the changes written but not formatted.
 */
export const updateMany = Effect.fnUntraced(function* (
  self: Repo,
  ids: ReadonlyArray<string>,
  change: (task: TaskWithBody) => { info: TaskInfo; body: string },
) {
  const texts = yield* Effect.forEach(ids, (id) =>
    read(self, id).pipe(
      Effect.map(change),
      Effect.flatMap((next) => Codec.encode(self.describe(id), next.info, next.body)),
    ),
  );

  yield* Effect.forEach(
    ids,
    (id, i) =>
      Effect.mapError(
        self.write(id, texts[i]!),
        (cause) => new TaskWriteError({ file: self.describe(id), cause }),
      ),
    { discard: true },
  );

  yield* self.formatStored(ids);
});

export function updateInfo(self: Repo, id: string, change: (info: TaskInfo) => TaskInfo) {
  return update(self, id, (task) => ({ info: change(task.info), body: task.body }));
}

/** A task's file, for what only works with one: an editor, a path printed for
 * a shell. The cli only ever stands in a repo on disk, so one without files is
 * a bug there. */
export function file(self: Repo, id: string) {
  return Option.match(self.locate(id), {
    onNone: () => Effect.die(`${id} is not kept in a file`),
    onSome: Effect.succeed,
  });
}

export function remove(self: Repo, ids: ReadonlyArray<string>) {
  return Effect.forEach(ids, self.remove, { discard: true });
}
