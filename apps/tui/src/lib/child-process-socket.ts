import { Cause, Effect, Predicate, Queue, Stream } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { Socket } from "effect/socket";

/**
 * A spawned process's stdout and stdin as a `Socket`, so the socket protocols
 * built on top of one can talk over a pipe. The process exiting closes it.
 */
export function fromChildProcess(handle: ChildProcessSpawner.ChildProcessHandle): Socket.Socket {
  const encoder = new TextEncoder();
  const toBytes = (chunk: Uint8Array | string) => {
    return Predicate.isString(chunk) ? encoder.encode(chunk) : chunk;
  };

  const reader = Stream.toPull(handle.stdout).pipe(
    Effect.map((pull): Socket.Reader => ({
      pull: Effect.mapError(pull, (err) => {
        return new Socket.SocketError({
          reason: Cause.isDone(err)
            ? new Socket.SocketCloseError({ code: 1000, closeReason: "process exited" })
            : new Socket.SocketReadError({ cause: err }),
        });
      }),
      upgrade: () => {
        return Effect.fail(new Socket.SocketError({ reason: new Socket.SocketUpgradeError({}) }));
      },
    })),
  );

  const writer = Queue.unbounded<Uint8Array, Cause.Done>().pipe(
    Effect.tap((queue) => {
      return Stream.fromQueue(queue).pipe(Stream.run(handle.stdin), Effect.forkScoped);
    }),
    Effect.tap((queue) => {
      return Effect.addFinalizer(() => Queue.end(queue));
    }),
    Effect.map((queue): Socket.Writer => ({
      write: (chunk) => {
        return Socket.isCloseEvent(chunk)
          ? Queue.end(queue)
          : Effect.asVoid(Queue.offer(queue, toBytes(chunk)));
      },
      writeAll: (chunks) => {
        return Effect.asVoid(Queue.offerAll(queue, chunks.map(toBytes)));
      },
    })),
  );

  return Socket.make({ reader, writer });
}
