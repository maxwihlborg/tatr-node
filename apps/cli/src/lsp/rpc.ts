import { Array, Effect, Optic, Option, Path, Ref, Schema, Stream } from "effect";
import { constant } from "effect/Function";
import { Rpc, RpcGroup } from "effect/rpc";
import type {
  CodeActionParams,
  CompletionParams,
  DefinitionParams,
  DidChangeTextDocumentParams,
  DidCloseTextDocumentParams,
  DidOpenTextDocumentParams,
  HoverParams,
  ReferenceParams,
} from "vscode-languageserver-protocol";
import type { TextDocumentIdentifier } from "vscode-languageserver-protocol";
import { TextDocument, type DocumentUri } from "vscode-languageserver-textdocument";

import * as Codec from "../lib/codec.ts";
import { runCollectSorted } from "../lib/functions.ts";
import { idAt, idSpanAt } from "../lib/marker.ts";
import * as Repo from "../repo/repo.ts";
import { Repos } from "../repo/repos.ts";
import type { TaskInfo } from "../schema.ts";
import { byLocation, Mint, Workspace } from "../services/index.ts";
import { EMPTY_COMPLETION, INCREMENTAL_SYNC, REFERENCE_ITEM, TASK_START } from "./constants.ts";
import {
  CodeAction,
  CompletionItem,
  CompletionList,
  Hover,
  InitializeParams,
  InitializeResult,
  Location,
  type Position,
  PositionRange,
} from "./schema.ts";

/** What completion needs of a task, from its file or the client's copy. */
interface Listed {
  readonly id: string;
  readonly info: TaskInfo;
}

interface CreatedTask {
  readonly uri: URL;
  readonly text: string;
}

/**
 * Payloads are handed over as they came off the wire, the types are the
 * client's promise about them rather than something we check
 */
export function Unchecked<A>() {
  return Schema.Unknown as Schema.Codec<A, unknown>;
}

export const LanguageServerRpcGroup = RpcGroup.make(
  Rpc.make("ping", {
    payload: Schema.Unknown,
    success: Schema.String,
  }),
  Rpc.make("initialize", {
    payload: InitializeParams,
    success: InitializeResult,
  }),
  Rpc.make("initialized", {
    payload: Schema.Unknown,
    success: Schema.Void,
  }),
  Rpc.make("shutdown", {
    payload: Schema.Unknown,
    success: Schema.Null,
  }),
  Rpc.make("exit", {
    payload: Schema.Unknown,
    success: Schema.Void,
  }),
  Rpc.make("textDocument/didOpen", {
    payload: Unchecked<DidOpenTextDocumentParams>(),
    success: Schema.Void,
  }),
  Rpc.make("textDocument/didChange", {
    payload: Unchecked<DidChangeTextDocumentParams>(),
    success: Schema.Void,
  }),
  Rpc.make("textDocument/didClose", {
    payload: Unchecked<DidCloseTextDocumentParams>(),
    success: Schema.Void,
  }),
  Rpc.make("textDocument/definition", {
    payload: Unchecked<DefinitionParams>(),
    success: Schema.NullOr(Location),
  }),
  Rpc.make("textDocument/references", {
    payload: Unchecked<ReferenceParams>(),
    success: Schema.Array(Location),
  }),
  Rpc.make("textDocument/hover", {
    payload: Unchecked<HoverParams>(),
    success: Schema.NullOr(Hover),
  }),
  Rpc.make("textDocument/codeAction", {
    payload: Unchecked<CodeActionParams>(),
    success: Schema.Array(CodeAction),
  }),
  Rpc.make("textDocument/completion", {
    payload: Unchecked<CompletionParams>(),
    success: CompletionList,
  }),
);

export const LanguageServerRpcHandlers = LanguageServerRpcGroup.toLayer(
  Effect.gen(function* () {
    const repos = yield* Repos;
    const workspace = yield* Workspace;
    const path = yield* Path.Path;
    const mint = yield* Mint;

    const createdRef = yield* Ref.make<Record<string, CreatedTask>>({});
    const docsRef = yield* Ref.make<Record<DocumentUri, TextDocument>>({});

    const _created = Optic.id<Record<string, CreatedTask>>();
    const _document = Optic.id<Record<DocumentUri, TextDocument>>();

    function rememberTask(id: string, task: CreatedTask) {
      return Ref.update(createdRef, _created.optionalKey(id).modify(constant(task)));
    }

    function getRememberedTask(id: string) {
      return Effect.map(Ref.get(createdRef), (c) =>
        Option.fromUndefinedOr(_created.optionalKey(id).get(c)),
      );
    }

    function forgetTask(id: string) {
      return Ref.update(createdRef, _created.optionalKey(id).modify(constant(undefined)));
    }

    function updateDocument(id: DocumentUri, fn: (doc: TextDocument) => TextDocument) {
      return Ref.update(
        docsRef,
        _document.optionalKey(id).modify((doc) => doc && fn(doc)),
      );
    }

    function getDocument(id: DocumentUri) {
      return Effect.map(Ref.get(docsRef), (d) =>
        Option.fromUndefinedOr(_document.optionalKey(id).get(d)),
      );
    }

    function setDocument(id: DocumentUri, doc: TextDocument) {
      return Ref.update(
        docsRef,
        _document.optionalKey(id).modify(() => doc),
      );
    }

    function removeDocument(id: DocumentUri) {
      return Ref.update(docsRef, _document.optionalKey(id).modify(constant(undefined)));
    }

    function getIdAtPosition(textDocument: TextDocumentIdentifier, position: Position) {
      return getDocument(textDocument.uri).pipe(
        Effect.map(
          Option.flatMap((doc) =>
            idAt(
              doc.getText({
                start: { line: position.line, character: 0 },
                end: { line: position.line + 1, character: 0 },
              }),
              position.character,
            ),
          ),
        ),
      );
    }

    /** The document's path, and the repo governing it: each document finds its
     * own, so one server answers for every repo the editor has open. */
    const repoOf = Effect.fnUntraced(function* (textDocument: TextDocumentIdentifier) {
      const file = yield* path.fromFileUrl(new URL(textDocument.uri));

      return { file, repo: yield* repos.at(path.dirname(file)) };
    });

    /** Tasks the client holds that the repo does not have yet, by id. */
    function listPendingIn(repo: Repo.Repo, onDisk: ReadonlySet<string>) {
      return Effect.gen(function* () {
        const pending = new Map<string, string>();

        function claim(file: Option.Option<string>, text: () => string) {
          const id = Option.flatMap(file, repo.idOf);

          if (Option.isNone(id) || onDisk.has(id.value) || pending.has(id.value)) {
            return;
          }
          pending.set(id.value, text());
        }

        // Open first: where the client has both, its buffer is the fresher
        // of the two, and the note is what that buffer started as
        const docs = yield* Ref.get(docsRef);

        for (const [uri, doc] of Object.entries(docs)) {
          claim(yield* Effect.option(path.fromFileUrl(new URL(uri))), () => doc.getText());
        }

        const created = yield* Ref.get(createdRef);

        for (const task of Object.values(created)) {
          claim(yield* Effect.option(path.fromFileUrl(task.uri)), () => task.text);
        }

        return pending;
      });
    }

    /** A task's front matter from text the client holds. */
    function parsed(
      repo: Repo.Repo,
      id: string,
      text: string,
    ): Effect.Effect<Listed, Repo.TaskError> {
      return Codec.parse(text).pipe(
        Effect.map((info) => ({ id, info })),
        Effect.mapError((cause) => new Repo.TaskError({ file: repo.describe(id), cause })),
      );
    }

    /**
     * The tasks of a repo, read from the client's copy wherever it holds one:
     * a task open for editing is fresher than its file, and one a code action
     * just made may not be written yet.
     */
    function listTasksIn(repo: Repo.Repo) {
      return Stream.unwrap(
        Effect.gen(function* () {
          const ids = yield* Repo.ids(repo);
          const pending = yield* listPendingIn(repo, new Set(ids));

          const open = (id: string) =>
            Option.match(repo.locate(id), {
              onNone: () => Effect.succeed(Option.none<TextDocument>()),
              onSome: (file) =>
                Effect.flatMap(path.toFileUrl(file), (uri) => getDocument(uri.href)),
            });

          return Stream.concat(
            Stream.fromIterable(ids).pipe(
              Stream.filterMapEffect((id) =>
                open(id).pipe(
                  Effect.flatMap((doc) =>
                    Option.isSome(doc)
                      ? parsed(repo, id, doc.value.getText())
                      : Repo.readTask(repo, id),
                  ),
                  Effect.result,
                ),
              ),
            ),
            Stream.fromIterable(pending).pipe(
              Stream.filterMapEffect(([id, text]) => Effect.result(parsed(repo, id, text))),
            ),
          );
        }),
      );
    }

    /**
     * Where a task is, for the client to jump to. A remembered task is a bridge
     * until the client writes the file, so the first lookup that reads it off
     * disk drops the note.
     */
    function getTaskUri(repo: Repo.Repo, id: string) {
      return Repo.readTask(repo, id).pipe(
        Effect.tap(() => forgetTask(id)),
        Effect.flatMap(() => Repo.file(repo, id)),
        Effect.flatMap((file) => path.toFileUrl(file)),
        Effect.catch((err) =>
          Effect.flatMap(
            getRememberedTask(id),
            Option.match({
              onSome: (pending) => Effect.succeed(pending.uri),
              onNone: () => Effect.fail(err),
            }),
          ),
        ),
      );
    }

    return LanguageServerRpcGroup.of({
      ["ping"]: () => {
        return Effect.succeed("pong");
      },
      ["initialize"]: ({ initializationOptions }) => {
        return Effect.succeed({
          capabilities: {
            textDocumentSync: { openClose: true, change: INCREMENTAL_SYNC },
            definitionProvider: true,
            hoverProvider: true,
            referencesProvider: initializationOptions?.references ?? false,
            codeActionProvider: true,
            completionProvider: { triggerCharacters: ["[", "("] },
          },
          serverInfo: {
            name: "tatr",
            version: __VERSION__,
          },
        });
      },
      ["initialized"]: () => {
        return Effect.void;
      },
      ["shutdown"]: () => {
        return Effect.succeed(null);
      },
      /**
       * The client only sends this once it has our shut down reply, and the
       * spec wants the process gone, not unwound
       */
      ["exit"]: () => {
        return Effect.sync(() => process.exit(0));
      },
      ["textDocument/didOpen"]: ({ textDocument }) => {
        return setDocument(
          textDocument.uri,
          TextDocument.create(
            textDocument.uri,
            textDocument.languageId,
            textDocument.version,
            textDocument.text,
          ),
        );
      },
      ["textDocument/didChange"]: ({ textDocument, contentChanges }) => {
        return updateDocument(textDocument.uri, (doc) =>
          TextDocument.update(doc, contentChanges, textDocument.version),
        );
      },
      ["textDocument/didClose"]: ({ textDocument }) => {
        return removeDocument(textDocument.uri);
      },
      ["textDocument/definition"]: Effect.fnUntraced(
        function* ({ textDocument, position }) {
          const id = yield* getIdAtPosition(textDocument, position);
          if (Option.isNone(id)) {
            return null;
          }

          const { repo } = yield* repoOf(textDocument);

          return {
            uri: yield* getTaskUri(repo, id.value),
            range: TASK_START,
          };
        },
        Effect.catch((err) => {
          switch (err._tag) {
            case "ConfigError":
            case "BadArgument":
              return Effect.as(Effect.logDebug(err.message), null);
            default: {
              return Effect.succeed(null);
            }
          }
        }),
      ),
      ["textDocument/references"]: Effect.fnUntraced(
        function* ({ textDocument, position, context }) {
          const { file, repo } = yield* repoOf(textDocument);

          let id = yield* getIdAtPosition(textDocument, position);

          // Off an id inside a task file, the task the file *is* stands in
          // for the one under the cursor: asking for references anywhere in
          // a task is asking who points at that task
          if (Option.isNone(id)) {
            id = repo.idOf(file);
          }

          if (Option.isNone(id)) {
            return [];
          }

          const references = yield* workspace.referencesOf(repo, id.value).pipe(
            runCollectSorted(byLocation),
            Effect.flatMap(
              Effect.forEach((match) =>
                Effect.map(path.toFileUrl(match.file), (uri) => ({
                  uri,
                  range: {
                    start: { line: match.line, character: match.character },
                    end: { line: match.line, character: match.character + match.length },
                  },
                })),
              ),
            ),
          );

          if (!context.includeDeclaration) {
            return references;
          }

          // No search finds the declaration: a task's id is in the name of
          // its file, not in anything the file holds. Asking the same way
          // `definition` does covers the task the client has not written yet
          const declaration = yield* Effect.option(getTaskUri(repo, id.value));

          if (Option.isNone(declaration)) {
            return references;
          }

          return [{ uri: declaration.value, range: TASK_START }, ...references];
        },
        Effect.catch((err) => {
          switch (err._tag) {
            case "ConfigError":
            case "BadArgument":
              return Effect.as(Effect.logDebug(err.message), []);
            default: {
              return Effect.succeed([]);
            }
          }
        }),
      ),
      ["textDocument/hover"]: Effect.fnUntraced(
        function* ({ textDocument, position }) {
          const id = yield* getIdAtPosition(textDocument, position);
          if (Option.isNone(id)) {
            return null;
          }

          const { repo } = yield* repoOf(textDocument);
          const uri = yield* getTaskUri(repo, id.value);

          // The client may be holding a task it has not written yet, in which
          // case its copy is the only one there is
          const value = yield* getDocument(uri.href).pipe(
            Effect.flatMap(
              Option.match({
                onSome: (doc) => Effect.succeed(doc.getText()),
                onNone: () => Stream.mkString(Stream.decodeText(repo.read(id.value))),
              }),
            ),
          );

          // A task file is `markdown` already, front matter and all
          return Hover.make({
            contents: {
              kind: "markdown",
              value,
            },
          });
        },
        Effect.catch((err) => {
          switch (err._tag) {
            case "ConfigError":
            case "BadArgument":
              return Effect.as(Effect.logDebug(err.message), null);
            default: {
              return Effect.succeed(null);
            }
          }
        }),
      ),
      ["textDocument/codeAction"]: Effect.fnUntraced(
        function* ({ textDocument, range }) {
          const doc = yield* getDocument(textDocument.uri);
          if (Option.isNone(doc)) {
            return [];
          }

          const line = doc.value.getText({
            start: { line: range.start.line, character: 0 },
            end: { line: range.start.line + 1, character: 0 },
          });

          const { file, repo } = yield* repoOf(textDocument);

          const marker = repo.context.config.markers.markerAt(line);
          if (Option.isNone(marker)) {
            return [];
          }

          const id = yield* mint.nextId;
          const taskUri = yield* path.toFileUrl(yield* Repo.file(repo, id));

          // the client writes this one, so it is formatted here or not at all
          const text = yield* repo.format(
            id,
            yield* Codec.encodeNew(repo.describe(id), {
              title: marker.value.title.length > 0 ? marker.value.title : id,
              tags: workspace.taggedFor(
                repo,
                [file],
                Option.liftPredicate(marker.value.tags, Array.isReadonlyArrayNonEmpty),
              ),
              priority: Option.none(),
              body: Option.none(),
            }),
          );

          yield* rememberTask(id, { uri: taskUri, text });

          return [
            CodeAction.make({
              title: `Create tatr task for ${marker.value.word}`,
              kind: "quickfix",
              edit: {
                documentChanges: [
                  {
                    textDocument: { uri: taskUri, version: null },
                    edits: [
                      {
                        range: TASK_START,
                        newText: text,
                      },
                    ],
                  },
                  {
                    textDocument: {
                      uri: new URL(textDocument.uri),
                      version: doc.value.version,
                    },
                    edits: [
                      {
                        range: {
                          start: { line: range.start.line, character: marker.value.from },
                          end: { line: range.start.line, character: marker.value.to },
                        },
                        newText: `${marker.value.word}(${id}):`,
                      },
                    ],
                  },
                ],
              },
            }),
          ];
        },
        Effect.catch((err) => {
          switch (err._tag) {
            case "ConfigError":
            case "BadArgument":
              return Effect.as(Effect.logDebug(err.message), []);
            default: {
              return Effect.succeed([]);
            }
          }
        }),
      ),
      ["textDocument/completion"]: Effect.fnUntraced(
        function* ({ textDocument, position }) {
          const doc = yield* getDocument(textDocument.uri);
          if (Option.isNone(doc)) {
            return EMPTY_COMPLETION;
          }

          const line = doc.value.getText({
            start: { line: position.line, character: 0 },
            end: { line: position.line + 1, character: 0 },
          });

          const span = idSpanAt(line, position.character);
          if (Option.isNone(span)) {
            return EMPTY_COMPLETION;
          }

          const { repo } = yield* repoOf(textDocument);

          const range = PositionRange.make({
            start: { line: position.line, character: span.value.from },
            end: { line: position.line, character: span.value.to },
          });

          const items = yield* listTasksIn(repo).pipe(
            Stream.filter((task) => !task.info.closed),
            // The id is what gets written, the title is what gets read, so
            // clients filter on the title
            Stream.map((task) =>
              CompletionItem.make({
                label: task.info.title,
                kind: REFERENCE_ITEM,
                detail: task.id,
                textEdit: { range, newText: task.id },
              }),
            ),
            runCollectSorted(CompletionItem.orderByLabel),
          );

          return CompletionList.make({
            isIncomplete: false,
            items,
          });
        },
        Effect.catch((err) => {
          switch (err._tag) {
            case "ConfigError":
            case "BadArgument":
              return Effect.as(Effect.logDebug(err.message), EMPTY_COMPLETION);
            default: {
              return Effect.succeed(EMPTY_COMPLETION);
            }
          }
        }),
      ),
    });
  }),
);
