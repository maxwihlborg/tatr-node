import { createCliRenderer } from "@opentui/core";
import { Context, Deferred, Effect, Exit, Layer } from "effect";

/**
 * The OpenTUI renderer, owned here rather than by `OpenTuiHost.run`, so the
 * terminal can be handed to a program such as `$EDITOR` and taken back.
 */
export class Terminal extends Context.Service<Terminal>()("@tatr/tui/Terminal", {
  make: Effect.gen(function* () {
    const destroyed = yield* Deferred.make<void>();
    const renderer = yield* Effect.acquireRelease(
      Effect.promise(() =>
        createCliRenderer({ onDestroy: () => Deferred.doneUnsafe(destroyed, Exit.void) }),
      ),
      (renderer) =>
        Effect.promise(async () => {
          if (!renderer.isDestroyed) renderer.destroy();
          await renderer.closed;
        }),
    );

    /** Runs `effect` with the terminal given back, as it was before the tui. */
    const suspended = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.promise(() => renderer.suspend()),
        () => effect,
        () => Effect.promise(() => renderer.resume()),
      );

    return { renderer, suspended, destroyed: Deferred.await(destroyed) };
  }),
}) {
  static layer = Layer.effect(this, this.make);
}
