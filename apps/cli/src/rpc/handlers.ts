import {
  InvalidQuery,
  TaskDetail,
  TaskNotFound,
  Segments,
  TaskSummary,
  TatrRpcs,
  contractVersion,
  type TaskInfo as WireInfo,
  type ViewQuery,
} from "@tatr-node/contract";
import { Array, Effect, Option, Schema, Stream } from "effect";

import { shortestUniqueSuffixes } from "../lib/abbrev.ts";
import * as Codec from "../lib/codec.ts";
import type { TaskFields } from "../lib/codec.ts";
import { runCollectSorted } from "../lib/functions.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import type { Task, TaskInfo, TaskWithBody } from "../schema.ts";
import { Mint, Query } from "../services/index.ts";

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

/** A view's constraints; none constrains nothing. */
interface CompiledView {
  /** Its filter passes and no view it excepts shows the task. */
  readonly passes: Option.Option<Query.Program>;
  /** Tried in order: the first that takes a task places it. */
  readonly sections: ReadonlyArray<Option.Option<Query.Program>>;
  /** It passes and some section takes it: what an excepting view rules out. */
  readonly shows: Option.Option<Query.Program>;
}

function compileMatch(query: Option.Option<string>, view: string, segment?: string) {
  return Option.match(query, {
    onNone: () => {
      return Effect.succeedNone;
    },
    onSome: (query) => {
      return Query.compileQuery(query).pipe(
        Effect.map(Option.some),
        Effect.catchTag("CompileError", (err) => {
          return new InvalidQuery({ query, view, segment, message: err.message });
        }),
      );
    },
  });
}

/** Ruling out what another view shows: all of it when that view shows every
 * task, the one place a constant lands in a program. */
function excluded(other: CompiledView): Option.Option<Query.Program> {
  return Option.some(
    Option.match(other.shows, {
      onNone: () => {
        return Query.never;
      },
      onSome: Query.not,
    }),
  );
}

/** A view as constraints, the views it excepts compiled into it. A section's
 * status replaces the view's rather than narrowing it, so it lives in the
 * section, not in `passes`. */
function compileView(view: ViewQuery): Effect.Effect<CompiledView, InvalidQuery> {
  return Effect.gen(function* () {
    const filter = yield* compileMatch(view.filter, view.name);
    const except = yield* Effect.forEach(view.except, compileView);
    const sections = yield* Effect.forEach(view.sections, (section) => {
      return Effect.map(compileMatch(section.match, view.name, section.name), (match) => {
        return Query.every([
          Query.status(Option.getOrElse(section.status, () => view.status)),
          match,
        ]);
      });
    });

    const passes = Query.every([filter, ...except.map(excluded)]);

    return { passes, sections, shows: Query.every([passes, Query.some(sections)]) };
  });
}

/** `Repo.read` hands back a body that starts with the blank line after the
 * closing `---`, so a replacement is spelled the same way. */
function bodyOf(text: string) {
  return `\n${text.trim()}\n`;
}

/** What `Update` and `UpdateMany` both change; left out is left alone. */
interface InfoPatch {
  readonly priority?: number;
  readonly addTags?: ReadonlyArray<string>;
  readonly removeTags?: ReadonlyArray<string>;
  readonly closed?: boolean;
}

function patchInfo(info: TaskInfo, { priority, addTags, removeTags, closed }: InfoPatch): TaskInfo {
  return {
    ...info,
    priority: priority ?? info.priority,
    closed: closed ?? info.closed,
    tags: Array.dedupe([
      ...info.tags.filter((tag) => !removeTags?.includes(tag)),
      ...(addTags ?? []),
    ]),
  };
}

/**
 * Handlers answering for the repo whose config is found from `root`, resolved
 * once: a front end talks to one repo for as long as it runs.
 */
export function RpcHandlers(root: string) {
  return TatrRpcs.toLayer(
    Effect.gen(function* () {
      const mint = yield* Mint;
      const repo = yield* (yield* Repos).at(root);
      const { config } = repo.context;

      /** Ids on the wire are canonical, so there is no suffix to resolve. */
      const known = Effect.fnUntraced(function* (id: string) {
        if (!(yield* Effect.orDie(repo.exists(id)))) {
          return yield* new TaskNotFound({ id });
        }
        return id;
      });

      // The order was checked when the config was read, and a task that will
      // not read lists as broken rather than failing the listing.
      const listSorted = (filter: (task: Task) => boolean = () => true) =>
        Effect.gen(function* () {
          const order = yield* Effect.orDie(Query.compileOrder(config.order));

          return yield* Effect.orDie(
            runCollectSorted(Stream.filter(Repo.list(repo), filter), order),
          );
        });

      const rewrite = Effect.fnUntraced(function* (
        id: string,
        update: (task: TaskWithBody) => { info: TaskInfo; body: string },
      ) {
        yield* Repo.update(repo, yield* known(id), update);
      });

      const create = (id: string, fields: TaskFields) =>
        Repo.create(repo, id, fields).pipe(
          // A freshly minted id that is taken, or the task just written not
          // reading back, are bugs rather than anything the client did.
          Effect.catchTags({
            TaskAlreadyExistError: Effect.die,
            TaskError: Effect.die,
            PlatformError: Effect.die,
          }),
        );

      return TatrRpcs.of({
        Handshake: () => {
          return Effect.succeed({
            contract: contractVersion,
            cli: __VERSION__,
          });
        },

        Config: Effect.fnUntraced(function* () {
          const { taskDir, formatter, order, markers, autoTags, ...rest } = config;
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
          const ops =
            query.trim() === ""
              ? Query.always
              : yield* Query.compileQuery(query).pipe(
                  Effect.catchTag("CompileError", (err) => {
                    return new InvalidQuery({ query, message: err.message });
                  }),
                );

          const tasks = yield* listSorted(Query.filter(ops));

          return Array.map(tasks, (task) =>
            TaskSummary.make({ id: task.id, info: wireInfo(task.info) }),
          );
        }),

        View: Effect.fnUntraced(function* (view) {
          const compiled = yield* compileView(view);
          const segments = view.sections;
          const takes = compiled.sections.map(Query.predicate);

          const ids = segments.map((): Array<string> => []);
          const tasks: Record<string, WireInfo> = {};

          for (const task of yield* listSorted(Query.predicate(compiled.passes))) {
            const index = takes.findIndex((take) => take(task));

            if (~index) {
              ids[index]!.push(task.id);
              tasks[task.id] = wireInfo(task.info);
            }
          }

          const lengths = shortestUniqueSuffixes(yield* Effect.orDie(Repo.ids(repo)));

          return Segments.make({
            tasks,
            unique: Object.fromEntries(
              Object.keys(tasks).map((id) => [id, lengths.get(id) ?? id.length]),
            ),
            segments: segments.map((segment, i) => ({ name: segment.name, ids: ids[i]! })),
          });
        }),

        // A store without files has nothing to hand an editor, and the
        // contract has no way to say so: a front end on one is a bug.
        Locate: ({ id }) =>
          Effect.flatMap(known(id), (id) =>
            Option.match(repo.locate(id), {
              onNone: () => Effect.die(`${id} is not kept in a file`),
              onSome: (file) => Effect.succeed({ file }),
            }),
          ),

        Get: Effect.fnUntraced(function* ({ id }) {
          const task = yield* Repo.read(repo, yield* known(id));

          return TaskDetail.make({ id, info: wireInfo(task.info), body: task.body });
        }),

        Create: Effect.fnUntraced(function* (params) {
          const id = yield* Effect.orDie(mint.nextId);

          yield* create(id, {
            title: params.title,
            tags: Option.fromUndefinedOr(params.tags),
            priority: Option.fromUndefinedOr(params.priority),
            body: Option.fromUndefinedOr(params.body),
          });

          return { id };
        }),

        CreateFromText: Effect.fnUntraced(function* ({ text }) {
          const draft = yield* Codec.parseFullText("new task", text);
          const id = yield* Effect.orDie(mint.nextId);

          yield* create(id, {
            title: draft.info.title,
            tags: Option.some(draft.info.tags),
            priority: Option.some(draft.info.priority),
            body: Option.liftPredicate(draft.body.trim(), (body) => body !== ""),
          });

          return { id };
        }),

        Update: ({ id, title, body, ...patch }) => {
          return rewrite(id, (task) => ({
            info: { ...patchInfo(task.info, patch), title: title ?? task.info.title },
            body: body === undefined ? task.body : bodyOf(body),
          }));
        },

        UpdateMany: Effect.fnUntraced(function* ({ ids, ...patch }) {
          yield* Effect.forEach(ids, known);
          yield* Repo.updateMany(repo, ids, (task) => ({
            info: patchInfo(task.info, patch),
            body: task.body,
          }));

          return { updated: ids };
        }),

        Remove: Effect.fnUntraced(function* ({ ids }) {
          yield* Effect.forEach(ids, known);
          yield* Effect.orDie(Repo.remove(repo, ids));

          return { removed: ids };
        }),

        Close: ({ id }) => {
          return rewrite(id, (task) => ({ info: { ...task.info, closed: true }, body: task.body }));
        },

        Watch: () => Stream.orDie(repo.watch),
      });
    }),
  );
}
