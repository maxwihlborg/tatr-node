import type { ViewDef } from "@tatr-node/contract";
import { pipe, Context, Data, Effect, Layer, Schema } from "effect";

import { TuiConfig } from "../schema.ts";
import { TatrClient } from "./tatr-client.ts";

export class TuiConfigError extends Data.TaggedError("TuiConfigError")<{
  readonly cause: Schema.SchemaError;
}> {
  override get message() {
    return `The tui section of tatr.config.yaml is not valid\n\n${this.cause.message}`;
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
      client.Config().pipe(
        Effect.flatMap((config) =>
          pipe(
            config["tui"] ?? {},
            Schema.decodeUnknownEffect(TuiConfig),
            Effect.mapError((cause) => new TuiConfigError({ cause })),
          ),
        ),
      ),
    );

    /** The tasks a view shows, grouped into its sections, each in the order the
     * repo lists them. */
    function view(view: ViewDef) {
      return client.View({ filter: view.filter, status: view.status, sections: view.sections });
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

    function change(id: string, patch: TaskChangePatch) {
      return client.Update({ id, ...patch });
    }

    return { config, view, get, createFromText, locate, remove, change };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
