import { TaskChange } from "@tatr-node/contract";
import { Effect, Option, PlatformError, PubSub, Stream } from "effect";

import type { TatrContext } from "../services/config-service.ts";
import { make, type Repo } from "./primitives.ts";

const encoder = new TextEncoder();

/**
 * A repo held in a map of id to text, for tests. It has no files, so `locate`
 * answers none, and no formatter. `files` seeds it as a task dir would.
 */
export function memory(
  context: TatrContext,
  files: Record<string, string> = {},
): Effect.Effect<Repo> {
  return Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<TaskChange>();
    const texts = new Map(Object.entries(files));
    const modified = new Map([...texts.keys()].map((id) => [id, new Date()]));

    const notFound = (method: string, id: string) =>
      PlatformError.systemError({
        _tag: "NotFound",
        module: "Repo",
        method,
        pathOrDescriptor: id,
      });

    const textOf = (method: string, id: string) =>
      Effect.suspend(() => {
        const text = texts.get(id);
        return text === undefined ? Effect.fail(notFound(method, id)) : Effect.succeed(text);
      });

    return make({
      context,
      ids: Stream.suspend(() => Stream.fromIterable([...texts.keys()])),
      read: (id) =>
        Stream.fromEffect(textOf("read", id)).pipe(Stream.map((text) => encoder.encode(text))),
      write: (id, text) =>
        Effect.sync(() => {
          texts.set(id, text);
          modified.set(id, new Date());
        }).pipe(Effect.andThen(PubSub.publish(changes, TaskChange.make({ id, kind: "changed" })))),
      exists: (id) => Effect.sync(() => texts.has(id)),
      remove: (id) =>
        textOf("remove", id).pipe(
          Effect.andThen(
            Effect.sync(() => {
              texts.delete(id);
              modified.delete(id);
            }),
          ),
          Effect.andThen(PubSub.publish(changes, TaskChange.make({ id, kind: "removed" }))),
        ),
      stat: (id) =>
        Effect.map(textOf("stat", id), (text) => ({
          mtime: Option.fromUndefinedOr(modified.get(id)),
          atime: Option.none(),
          birthtime: Option.none(),
          size: BigInt(encoder.encode(text).length),
        })),
      watch: Stream.fromPubSub(changes),
      format: (_, text) => Effect.succeed(text),
      formatStored: () => Effect.void,
      locate: () => Option.none(),
      idOf: () => Option.none(),
      describe: (id) => id,
    });
  });
}
