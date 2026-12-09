import type { ViewDef, ViewQuery } from "@tatr-node/contract";
import { Option, Result } from "effect";

/**
 * The configured views as the cli is asked for them: a view without sections
 * becomes one list of its own name, and each `except` is replaced by the views
 * it names, theirs resolved in turn. Fails on a name used twice, an `except`
 * naming no view, or views that except each other.
 */
export const resolveViews = (
  views: ReadonlyArray<ViewDef>,
): Result.Result<ReadonlyArray<ViewQuery>, string> => {
  const byName = new Map<string, ViewDef>();
  for (const view of views) {
    if (byName.has(view.name)) {
      return Result.fail(`Two views are named ${view.name}`);
    }
    byName.set(view.name, view);
  }

  const resolved = new Map<string, ViewQuery>();

  const resolve = (
    view: ViewDef,
    path: ReadonlyArray<string>,
  ): Result.Result<ViewQuery, string> => {
    const done = resolved.get(view.name);
    if (done !== undefined) return Result.succeed(done);

    const except: Array<ViewQuery> = [];
    for (const name of view.except) {
      if (path.includes(name)) {
        return Result.fail(`Views except each other: ${[...path, name].join(" -> ")}`);
      }
      const other = byName.get(name);
      if (other === undefined) {
        return Result.fail(`View ${view.name} excepts ${name}, which is not a view`);
      }
      const result = resolve(other, [...path, name]);
      if (Result.isFailure(result)) return result;
      except.push(result.success);
    }

    const query: ViewQuery = {
      name: view.name,
      filter: view.filter,
      status: view.status,
      sections:
        view.sections.length > 0
          ? view.sections
          : [{ name: view.name, match: Option.none(), status: Option.none() }],
      except,
    };
    resolved.set(view.name, query);
    return Result.succeed(query);
  };

  const queries: Array<ViewQuery> = [];
  for (const view of views) {
    const result = resolve(view, [view.name]);
    if (Result.isFailure(result)) return Result.fail(result.failure);
    queries.push(result.success);
  }
  return Result.succeed(queries);
};
