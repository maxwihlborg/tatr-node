import {
  InvalidQuery,
  TaskDetail,
  TaskChange,
  TaskNotFound,
  Segments,
  TaskSummary,
  TatrRpcs,
  contractVersion,
  type TaskInfo as WireInfo,
  type TaskStatus,
  type ViewQuery,
} from "@tatr-node/contract";
import { Array, Effect, FileSystem, Option, Path, Result, Schema, Stream } from "effect";

import { shortestUniqueSuffixes } from "../lib/abbrev.ts";
import { runCollectSorted } from "../lib/functions.ts";
import type { Task, TaskInfo, TaskWithBody } from "../schema.ts";
import { AppService, ConfigService, Mint, Query } from "../services/index.ts";

/** The decoded front matter without the keys outside the schema, which the
 * file keeps but the wire does not carry. */
function wireInfo(info: TaskInfo): WireInfo {
  return {
    title: info.title,
    priority: info.priority,
    tags: info.tags,
    closed: info.closed,
  };
}

function statusAllows(status: TaskStatus, closed: boolean) {
  return status === "all" || (status === "closed") === closed;
}

interface CompiledView {
  /** Its filter passes and no view it excepts shows the task. */
  readonly passes: (task: Task) => boolean;
  /** The first section that takes a task, or -1. */
  readonly section: (task: Task) => number;
}

const always = () => true;

const compileMatch = (query: string, view: string, segment?: string) =>
  Query.compileQuery(query).pipe(
    Effect.map((ops) => Query.filter(ops)),
    Effect.catchTag(
      "CompileError",
      (err) =>
        new InvalidQuery({
          query,
          view,
          ...(segment === undefined ? {} : { segment }),
          message: err.message,
        }),
    ),
  );

/** A view as predicates, the views it excepts compiled with it: one shows a
 * task when it passes and a section takes it. */
const compileView = (view: ViewQuery): Effect.Effect<CompiledView, InvalidQuery> =>
  Effect.gen(function* () {
    const filter = yield* Option.match(view.filter, {
      onNone: () => Effect.succeed<(task: Task) => boolean>(always),
      onSome: (query) => compileMatch(query, view.name),
    });
    const except = yield* Effect.forEach(view.except, compileView);
    const matchers = yield* Effect.forEach(view.sections, (section) =>
      Option.match(section.match, {
        onNone: () => Effect.succeed<(task: Task) => boolean>(always),
        onSome: (query) => compileMatch(query, view.name, section.name),
      }),
    );

    const section = (task: Task) =>
      view.sections.findIndex(
        (one, i) =>
          statusAllows(
            Option.getOrElse(one.status, () => view.status),
            task.info.closed,
          ) && matchers[i]!(task),
      );

    return {
      passes: (task) =>
        filter(task) && !except.some((other) => other.passes(task) && other.section(task) !== -1),
      section,
    };
  });

/** `parseFullTask` hands back a body that starts with the blank line after the
 * closing `---`, so a replacement is spelled the same way. */
function bodyOf(text: string) {
  return `\n${text.trim()}\n`;
}

/**
 * Handlers answering for the repo whose config is found from `root`, resolved
 * once: a front end talks to one repo for as long as it runs.
 */
export function RpcHandlers(root: string) {
  return TatrRpcs.toLayer(
    Effect.gen(function* () {
      const config = yield* ConfigService;
      const app = yield* AppService;
      const mint = yield* Mint;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const context = yield* config.getContextFromRootUri(root);
      const { taskDir } = context;

      /** Ids on the wire are canonical, so there is no suffix to resolve. */
      const fileOf = Effect.fnUntraced(function* (id: string) {
        const file = config.taskFilePathIn(taskDir, id);

        if (!(yield* Effect.orDie(fs.exists(file)))) {
          return yield* new TaskNotFound({ id });
        }

        return file;
      });

      // The order was checked when the config was read, and a task that will
      // not read lists as broken rather than failing the listing.
      const listSorted = (filter: (task: Task) => boolean = () => true) =>
        Effect.gen(function* () {
          const order = yield* Effect.orDie(Query.compileOrder(context.config.order));

          return yield* Effect.orDie(
            runCollectSorted(Stream.filter(app.listFileInfoIn(taskDir), filter), order),
          );
        });

      const rewrite = Effect.fnUntraced(function* (
        id: string,
        update: (task: TaskWithBody) => { info: TaskInfo; body: string },
      ) {
        yield* app.updateTask(context, yield* fileOf(id), update);
      });

      return TatrRpcs.of({
        Handshake: () =>
          Effect.succeed({
            contract: contractVersion,
            cli: __VERSION__,
          }),

        Config: Effect.fnUntraced(function* () {
          const { taskDir, formatter, order, markers, autoTags, ...rest } = context.config;
          // Parsed yaml is json all the way down, so this only fails on a bug.
          const extra = yield* Effect.orDie(
            Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Json))(rest),
          );

          return {
            ...extra,
            taskDir,
            ...Option.match(formatter, { onNone: () => ({}), onSome: (n) => ({ formatter: n }) }),
            order,
            markers: markers.words,
            autoTags: autoTags.rules,
          };
        }),

        Query: Effect.fnUntraced(function* ({ query }) {
          const tasks =
            query.trim() === ""
              ? yield* listSorted()
              : yield* listSorted(
                  Query.filter(
                    yield* Query.compileQuery(query).pipe(
                      Effect.catchTag(
                        "CompileError",
                        (err) => new InvalidQuery({ query, message: err.message }),
                      ),
                    ),
                  ),
                );

          return Array.map(tasks, (task) =>
            TaskSummary.make({ id: task.id, info: wireInfo(task.info) }),
          );
        }),

        View: Effect.fnUntraced(function* (view) {
          const compiled = yield* compileView(view);
          const segments = view.sections;

          const ids = segments.map((): Array<string> => []);
          const tasks: Record<string, WireInfo> = {};

          for (const task of yield* listSorted(compiled.passes)) {
            const index = compiled.section(task);

            if (index !== -1) {
              ids[index]!.push(task.id);
              tasks[task.id] = wireInfo(task.info);
            }
          }

          const lengths = shortestUniqueSuffixes(yield* Effect.orDie(app.listTaskIdsIn(taskDir)));

          return Segments.make({
            tasks,
            unique: Object.fromEntries(
              Object.keys(tasks).map((id) => [id, lengths.get(id) ?? id.length]),
            ),
            segments: segments.map((segment, i) => ({ name: segment.name, ids: ids[i]! })),
          });
        }),

        Locate: ({ id }) => Effect.map(fileOf(id), (file) => ({ file })),

        Get: Effect.fnUntraced(function* ({ id }) {
          const task = yield* app.parseFullTask(yield* fileOf(id));

          return TaskDetail.make({ id, info: wireInfo(task.info), body: task.body });
        }),

        Create: Effect.fnUntraced(function* (params) {
          const id = yield* Effect.orDie(mint.nextId);

          yield* app
            .saveTaskIn(context, id, {
              title: params.title,
              tags: Option.fromUndefinedOr(params.tags),
              priority: Option.fromUndefinedOr(params.priority),
              body: Option.fromUndefinedOr(params.body),
            })
            .pipe(
              // A freshly minted id that is taken, or the file just written not
              // reading back, are bugs rather than anything the client did.
              Effect.catchTags({
                TaskAlreadyExistError: Effect.die,
                TaskError: Effect.die,
                PlatformError: Effect.die,
              }),
            );

          return { id };
        }),

        CreateFromText: Effect.fnUntraced(function* ({ text }) {
          const draft = yield* app.parseFullText("new task", text);
          const id = yield* Effect.orDie(mint.nextId);

          yield* app
            .saveTaskIn(context, id, {
              title: draft.info.title,
              tags: Option.some(draft.info.tags),
              priority: Option.some(draft.info.priority),
              body: Option.liftPredicate(draft.body.trim(), (body) => body !== ""),
            })
            .pipe(
              Effect.catchTags({
                TaskAlreadyExistError: Effect.die,
                TaskError: Effect.die,
                PlatformError: Effect.die,
              }),
            );

          return { id };
        }),

        Update: ({ id, title, priority, addTags, removeTags, body, closed }) =>
          rewrite(id, (task) => ({
            info: {
              ...task.info,
              title: title ?? task.info.title,
              priority: priority ?? task.info.priority,
              closed: closed ?? task.info.closed,
              tags: Array.dedupe([
                ...task.info.tags.filter((tag) => !removeTags?.includes(tag)),
                ...(addTags ?? []),
              ]),
            },
            body: body === undefined ? task.body : bodyOf(body),
          })),

        Remove: Effect.fnUntraced(function* ({ ids }) {
          const files = yield* Effect.forEach(ids, fileOf);
          yield* Effect.forEach(files, (file) => Effect.orDie(fs.remove(file)), { discard: true });

          return { removed: ids };
        }),

        Close: ({ id }) =>
          rewrite(id, (task) => ({ info: { ...task.info, closed: true }, body: task.body })),

        Watch: () =>
          fs.watch(taskDir).pipe(
            Stream.filterMap((event) =>
              Result.fromOption(
                // Watch events name the file relative to the watched directory.
                Option.map(
                  config.taskIdOfFileIn(taskDir, path.resolve(taskDir, event.path)),
                  (id) =>
                    TaskChange.make({ id, kind: event._tag === "Remove" ? "removed" : "changed" }),
                ),
                () => event,
              ),
            ),
            Stream.orDie,
          ),
      });
    }),
  );
}
