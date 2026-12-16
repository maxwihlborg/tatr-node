import { TaskParseError, TaskParseErrorReason, TaskWriteError } from "@tatr-node/contract";
import {
  Cause,
  Data,
  Effect,
  Option,
  type PlatformError,
  Stream,
  String,
  Struct,
  pipe,
} from "effect";

import { TaskInfo } from "../schema.ts";

/**
 * A task is markdown with yaml front matter between two `---` lines. These read
 * and write that text and nothing else: where it is kept is the store's
 * business. `label` names the task in errors, its path where it has one.
 */

export interface TaskFields {
  title: string;
  tags: Option.Option<ReadonlyArray<string>>;
  priority: Option.Option<number>;
  body: Option.Option<string>;
}

/** What a task reads as when its front matter does not: a row that sorts above
 * everything else and says what is wrong with it. */
export function broken(message: string) {
  return TaskInfo.make({
    title: `!! BROKEN, ${message} !!`,
    priority: 999,
    tags: [],
    closed: false,
  });
}

type Scan = Data.TaggedEnum<{
  Opening: {};
  Inside: { lines: string[] };
  Done: { matter: string };
}>;
const Scan = Data.taggedEnum<Scan>();

/** The yaml between the fences, reading no further than the closing one, so a
 * listing never reads a body. Fails with `NoSuchElementError` on a missing or
 * unclosed fence. */
export function frontMatter<E, R>(lines: Stream.Stream<string, E, R>) {
  return lines.pipe(
    Stream.scanEffect(
      () => Scan.Opening(),
      (acc: Scan, line) =>
        Scan.$match(acc, {
          Opening: () =>
            line === "---"
              ? Effect.succeed(Scan.Inside({ lines: [] }))
              : Effect.fail(new Cause.NoSuchElementError()),
          Inside: (s) =>
            line === "---"
              ? Effect.succeed(Scan.Done({ matter: s.lines.join("\n") }))
              : Effect.succeed(Struct.evolve(s, { lines: (ls) => ls.concat(line) })),
          Done: () => Effect.die("unreachable"),
        }),
    ),
    Stream.filter(Scan.$is("Done")),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.map((done) => done.matter),
  );
}

/** The front matter of text a caller already holds, such as an editor buffer
 * fresher than the file. Strict: no broken placeholder. */
export function parse(text: string) {
  return pipe(
    Stream.succeed(text),
    Stream.splitLines,
    frontMatter,
    Effect.flatMap(TaskInfo.decodeYaml),
  );
}

type Fold = Data.TaggedEnum<{
  Open: {};
  Header: { content: string };
  Task: { info: TaskInfo; body: string };
}>;
const Fold = Data.taggedEnum<Fold>();

/** Front matter and body. The body is every line after the closing fence, so
 * handing it back to `encode` unchanged writes the text back byte for byte. */
export function parseFull(
  label: string,
  source: Stream.Stream<Uint8Array, PlatformError.PlatformError>,
): Effect.Effect<{ readonly info: TaskInfo; readonly body: string }, TaskParseError> {
  const invalid = (message: string) =>
    new TaskParseError({
      file: label,
      reason: TaskParseErrorReason.cases.Invalid.make({ message }),
    });

  return source.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runFoldEffect(
      (): Fold => Fold.Open(),
      (acc, line) =>
        Fold.$match(acc, {
          Open: () =>
            line === "---"
              ? Effect.succeed(Fold.Header({ content: "" }))
              : Effect.fail(invalid("No yaml frontmatter")),
          Header: (header) =>
            line !== "---"
              ? Effect.succeed(Struct.evolve(header, { content: String.concat(line + "\n") }))
              : Effect.mapBoth(TaskInfo.decodeYaml(header.content), {
                  onSuccess: (info) => Fold.Task({ info, body: "" }),
                  onFailure: (cause) =>
                    new TaskParseError({
                      file: label,
                      reason: TaskParseErrorReason.cases.YamlParseError.make({ cause }),
                    }),
                }),
          Task: (task) => Effect.succeed(Struct.evolve(task, { body: String.concat(line + "\n") })),
        }),
    ),
    Effect.catchTag("PlatformError", (cause) =>
      Effect.fail(
        new TaskParseError({
          file: label,
          reason: TaskParseErrorReason.cases.PlatformError.make({ cause }),
        }),
      ),
    ),
    Effect.filterOrFail(Fold.$is("Task"), () => invalid("No closing frontmatter")),
    Effect.map(({ info, body }) => ({ info, body })),
  );
}

export function parseFullText(label: string, text: string) {
  return parseFull(label, Stream.make(new TextEncoder().encode(text)));
}

/** A task as it is first written: the defaults filled in, and the body, if
 * any, set off by blank lines. */
export function encodeNew(label: string, fields: TaskFields) {
  return Effect.mapBoth(
    TaskInfo.encodeYaml({
      title: fields.title,
      priority: Option.getOrElse(fields.priority, () => 50),
      closed: false,
      tags: Option.getOrElse(fields.tags, () => []),
    }),
    {
      onFailure: (cause) => new TaskWriteError({ file: label, cause }),
      onSuccess: (matter) =>
        [
          "---",
          matter.trimEnd(),
          "---",
          ...Option.match(fields.body, {
            onNone: () => [],
            onSome: (body) => ["", body.trim(), ""],
          }),
          "\n",
        ].join("\n"),
    },
  );
}

/** A task rewritten from front matter and a body as `parseFull` read it. */
export function encode(label: string, info: TaskInfo, body: string) {
  return Effect.mapBoth(TaskInfo.encodeYaml(info), {
    onFailure: (cause) => new TaskWriteError({ file: label, cause }),
    onSuccess: (matter) => ["---", matter.trimEnd(), "---", body].join("\n"),
  });
}
