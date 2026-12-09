---
title: "Repo: split domain, codec and store, keyed by id"
priority: 50
tags: cli, store, test, scope
closed: true
---

`AppService` mixes three concerns, and the rpc handlers, the lsp and the
`remove`/`prune` commands reach for `fs` directly besides:

- **domain**: suffix resolution and asking (`resolveTaskIn`, `askTaskIn`),
  `autoTags` (`taggedFor`), what an update means (`updateTask`,
  `updateTaskInfo`)
- **codec**: front matter in and out (`extractFrontMatter`, `decodeYaml`,
  `formatTask`, `parseFullText`), pure and indifferent to where text comes from
- **store**: `exists`, `stat`, `stream`, `writeFileString`, listing the task
  dir, and file paths throughout

Split them. Better design on its own, and an in memory store falls out of it for
fast, hermetic tests.

## `Repo`, a data type module

Effect's data type pattern: a value carrying a few primitives, and a module of
functions building the domain over them. Every front end gets a `Repo` its own
way, and the domain is the same for all:

- cli: `Repo.fromDir(process.cwd())`
- `tatr rpc`: once, where it was started
- mcp: per call, from the tool's `cwd`, since one server answers for any repo
  (so it is a value, never a single layer)
- lsp: from the workspace root uri
- tests: `Repo.memory(config, { DCCX…: "---\ntitle: …" })`

```ts
const TypeId = "~tatr/Repo" as const

export interface Repo extends Pipeable {
  readonly [TypeId]: typeof TypeId
  readonly config: RepoContext // a value, read at make
  readonly ids: Stream<string, StoreError>
  readonly lines: (id: string) => Stream<string, StoreError | TaskNotFound>
  readonly put: (id: string, text: string, mode: "create" | "replace") => Effect<void, StoreError>
  readonly remove: (ids: ReadonlyArray<string>) => Effect<void, StoreError>
  readonly modified: (id: string) => Effect<DateTime, StoreError>
  readonly locate: (id: string) => Option<string> // None without files
  readonly format: (text: string) => Effect<string, ConfigError> // the repo's formatter, captured
}

export const fromDir: (dir: string) => Effect<Repo, ConfigError, FileSystem | Path | Formatter>
export const memory: (config: RepoContext, files?: Record<string, string>) => Repo

// the domain, R = never, over the primitives
export const read = (self: Repo, id: string): Effect<TaskWithBody, TaskError> => …
export const write: {
  (id: string, task: TaskFields): (self: Repo) => Effect<void, WriteError>
  (self: Repo, id: string, task: TaskFields): Effect<void, WriteError>
} = dual(3, (self, id, task) =>
  Codec.encode(task).pipe(
    Effect.flatMap(self.format),
    Effect.flatMap((text) => self.put(id, text, "replace")),
  ),
)
export const resolve = (self: Repo, suffix: string) => … // suffix matching over self.ids
```

- **Primitives deal in text**, not `TaskInfo`: the markdown file stays the
  format whatever holds it, unknown front matter keys still survive a rewrite,
  the formatter still runs on text, and the codec stays the one place that knows
  front matter.
- **`lines` is a stream**, so listing still stops after the front matter.
- **Dependencies are captured at `fromDir`** (config, `FileSystem`, `Path`, the
  formatter), so a `Repo` has no `R` and nothing over it does either: no free
  function yields a service.
- **Config is a value**, read when the repo is made; the mcp makes one per call,
  so it still sees edits.
- **`locate` is a capability**: `tatr open`, `Locate`, `Watch` and lsp
  references need a path, and say so when a store has none.

## Keyed by id

File paths run through the api today: `resolveTask` hands back `{ id, file }`,
`parseFullTask(file)`, `updateTask(context, file, …)`, and the mcp builds paths
itself with `config.taskFilePathIn`. All of it moves to ids, a path only ever
coming from `locate`. The mcp's `TaskDetail.file` becomes optional. This is the
bulk of the work: every call site in the mcp, the rpc handlers and the cli
commands.

## Outside `Repo`

- **`Workspace`**: `referencesOf` (the `references` of `show_task`) and the
  lsp's markers grep the repo's source, not its tasks. Their own small service,
  on the file system everywhere, faked in tests; a non file store must not imply
  it can grep code.
- **`Mint`**: minting needs the clock and randomness, so it stays a service and
  the id is passed into `create`.

## Shape afterwards

- `Codec`: pure front matter in and out, tested without a store
- `Repo`: primitives plus the domain; `fromDir` and `memory`
- `Workspace`: source search
- cli commands, rpc handlers, mcp tools and the lsp: thin front ends, no `fs` of
  their own

No behaviour change: the existing tests are the net, and move to `Repo.memory`
where they only need tasks. Sqlite becomes possible but is not designed for.
