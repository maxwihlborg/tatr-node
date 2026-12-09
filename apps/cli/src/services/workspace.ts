import { Array, Context, Effect, Layer, Option, Path, Stream } from "effect";

import { idAt } from "../lib/marker.ts";
import type { Repo } from "../repo/primitives.ts";
import { FileUtils } from "./file-utils.ts";

/**
 * The source code around a repo's tasks, as opposed to the tasks themselves:
 * where an id is written down, as `[ID]` in a comment or `[[ID]]` in another
 * task, and which tags a file a task came out of earns it. Rooted where the
 * config sits, and on the file system whatever keeps the tasks.
 */
export class Workspace extends Context.Service<Workspace>()("@tatr/cli/Workspace", {
  make: Effect.gen(function* () {
    const fu = yield* FileUtils;
    const path = yield* Path.Path;

    const rootOf = (repo: Repo) => path.dirname(repo.context.configPath);

    function referencesOf(repo: Repo, id: string) {
      return Stream.filter(fu.grep(id, rootOf(repo)), (match) =>
        Option.contains(idAt(match.text, match.character), id),
      );
    }

    /**
     * The tags a task gets for having come out of `origins`, unioned with the
     * ones already given. Relative to the config, never the cwd — the lsp and
     * the mcp server answer for a repo they are not standing in — and matched
     * by `relative`, so a rule stops at a segment and `apps/cli` has nothing to
     * say about `apps/cli-legacy`.
     */
    function taggedFor(
      repo: Repo,
      origins: ReadonlyArray<string>,
      given: Option.Option<ReadonlyArray<string>>,
    ): Option.Option<ReadonlyArray<string>> {
      const root = rootOf(repo);
      const rules = Object.entries(repo.context.config.autoTags.rules);

      const auto = origins.flatMap((origin) => {
        const file = path.relative(root, path.resolve(origin));

        return rules.flatMap(([rule, tags]) =>
          path.relative(rule, file).startsWith("..") ? [] : tags,
        );
      });

      return Option.liftPredicate(
        Array.dedupe([...Option.getOrElse(given, () => []), ...auto]),
        Array.isReadonlyArrayNonEmpty,
      );
    }

    return { referencesOf, taggedFor };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
