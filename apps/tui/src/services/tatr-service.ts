import type { ViewQuery } from "@tatr-node/contract";
import { pipe, Context, Data, Effect, Layer, Result, Schema } from "effect";

import { resolveViews } from "../lib/views.ts";
import { TuiConfig } from "../schema.ts";
import { TatrClient } from "./tatr-client.ts";

export class TuiConfigError extends Data.TaggedError("TuiConfigError")<{
  readonly reason: string;
}> {
  override get message() {
    return `The tui section of tatr.config.yaml is not valid\n\n${this.reason}`;
  }
}

/** What a command line action changes on a task; left out is left alone. */
export interface TaskChangePatch {
  readonly addTags?: ReadonlyArray<string>;
  readonly removeTags?: ReadonlyArray<string>;
  readonly closed?: boolean;
  readonly priority?: number;
}

export class TatrService extends Context.Service<TatrService>()("@tatr/tui/TatrService", {
  make: Effect.gen(function* () {
    const client = yield* TatrClient;

    const config = yield* Effect.cached(
      Effect.flatMap(client.Config(), (config) =>
        pipe(
          config["tui"] ?? {},
          Schema.decodeUnknownEffect(TuiConfig),
          Effect.mapError((cause) => new TuiConfigError({ reason: cause.message })),
          Effect.flatMap(({ views, ...rest }) =>
            Result.match(resolveViews(views), {
              onSuccess: (views) => Effect.succeed({ ...rest, views }),
              onFailure: (reason) => Effect.fail(new TuiConfigError({ reason })),
            }),
          ),
        ),
      ),
    );

    /** The tasks a view shows, grouped into its sections, each in the order the
     * repo lists them. */
    function view(query: ViewQuery) {
      return client.View(query);
    }

    function get(id: string) {
      return client.Get({ id });
    }

    function locate(id: string) {
      return client.Locate({ id });
    }

    function createFromText(text: string) {
      return client.CreateFromText({ text });
    }

    function remove(ids: ReadonlyArray<string>) {
      return client.Remove({ ids });
    }

    /** One change to many tasks in a single call, all or none. */
    function changeMany(ids: ReadonlyArray<string>, patch: TaskChangePatch) {
      return client.UpdateMany({ ids, ...patch });
    }

    return { config, view, get, createFromText, locate, remove, changeMany };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
