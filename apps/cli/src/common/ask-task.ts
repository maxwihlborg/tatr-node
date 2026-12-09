import { Effect } from "effect";
import { Prompt } from "effect/cli";
import type { QuitError } from "effect/Terminal";

import * as Repo from "../repo/repo.ts";

/**
 * `Repo.resolve` for a person at the keyboard: several matches are a question,
 * not a failure. Piped stdin still gets the listing, since nothing there can
 * answer.
 */
export function askTask(repo: Repo.Repo, input: string) {
  return Repo.resolve(repo, input).pipe(
    Effect.catchTag(
      "TaskIdError",
      (err): Effect.Effect<string, Repo.TaskIdError | QuitError, Prompt.Environment> => {
        if (err.candidates.length === 0 || !process.stdin.isTTY) {
          return Effect.fail(err);
        }
        return Prompt.run(
          Prompt.Select({
            message: `${input} names more than one task, which was meant?`,
            choices: err.candidates.map((n) => ({
              description: n.id,
              title: n.title,
              value: n.id,
            })),
          }),
        );
      },
    ),
  );
}
