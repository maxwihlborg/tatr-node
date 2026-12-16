import type { ConfigError, TaskChange } from "@tatr-node/contract";
import type { Effect, Option, PlatformError, Stream } from "effect";
import { type Pipeable, pipeArguments } from "effect/Pipeable";

import type { Task } from "../schema.ts";
import type { TatrContext } from "../services/config-service.ts";

export const TypeId = "~tatr/Repo" as const;

export type TaskStat = Task["stat"];

export interface Primitives {
  readonly context: TatrContext;
  readonly ids: Stream.Stream<string, PlatformError.PlatformError>;
  readonly watch: Stream.Stream<TaskChange, PlatformError.PlatformError>;

  read(id: string): Stream.Stream<Uint8Array, PlatformError.PlatformError>;
  write(id: string, text: string): Effect.Effect<void, PlatformError.PlatformError>;
  exists(id: string): Effect.Effect<boolean, PlatformError.PlatformError>;
  remove(id: string): Effect.Effect<void, PlatformError.PlatformError>;
  stat(id: string): Effect.Effect<TaskStat, PlatformError.PlatformError>;
  /** The repo's formatter, run on the text a write is about to store. */
  format(id: string, text: string): Effect.Effect<string, ConfigError>;
  /** The repo's formatter over tasks already written, in one go rather than a
   * run per task. */
  formatStored(ids: ReadonlyArray<string>): Effect.Effect<void, ConfigError>;
  /** Where a task lives, or would: a path for an editor, the lsp or a watcher.
   * None for a store without files, and whatever needs one says so. */
  locate(id: string): Option.Option<string>;
  /** The task a path is, if it is one of this repo's. */
  idOf(file: string): Option.Option<string>;
  /** A task as named in an error: its path where it has one. */
  describe(id: string): string;
}

/**
 * Where a repo's tasks are kept, as the few primitives the domain in
 * `repo.ts` is built over. Keyed by id and dealing in text: the markdown with
 * its front matter stays the format whatever holds it. Everything a store needs
 * is captured when it is made, so none of these require a service.
 */
export interface Repo extends Pipeable, Primitives {
  readonly [TypeId]: typeof TypeId;
}

const Prototype = {
  [TypeId]: TypeId,
  pipe() {
    return pipeArguments(this, arguments);
  },
};

export function make(primitives: Primitives): Repo {
  return Object.assign(Object.create(Prototype), primitives);
}
