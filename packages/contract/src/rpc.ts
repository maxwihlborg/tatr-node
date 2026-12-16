import { Schema } from "effect";
import { Rpc, RpcGroup, RpcSerialization } from "effect/rpc";

import { RepoConfig } from "./config.ts";
import {
  ConfigError,
  InvalidQuery,
  TaskNotFound,
  TaskParseError,
  TaskWriteError,
} from "./errors.ts";
import { Segments, TaskChange, TaskDetail, TaskSummary, TaskTag, ViewQuery } from "./task.ts";
import { ContractVersion } from "./version.ts";

/** Ids are canonical: suffix resolution belongs to the cli and mcp, and a front
 * end only ever holds ids it was handed by `Query`. */
const TaskId = { id: Schema.String };

/** A write runs the repo's formatter, which is where a `ConfigError` comes from. */
const WriteFailure = Schema.Union([TaskWriteError, ConfigError]);
const RewriteFailure = Schema.Union([TaskNotFound, TaskParseError, TaskWriteError, ConfigError]);

export const TatrRpcs = RpcGroup.make(
  Rpc.make("Handshake", {
    success: Schema.Struct({
      contract: ContractVersion,
      cli: Schema.String,
    }),
  }),
  Rpc.make("Config", {
    success: RepoConfig,
  }),
  Rpc.make("Query", {
    payload: { query: Schema.String },
    success: Schema.Array(TaskSummary),
    error: InvalidQuery,
  }),
  /** A view: `filter`, `status` and `except` pick the tasks, `sections` group
   * them. Strict on the wire, where the config is lenient: every key is sent. */
  Rpc.make("View", {
    payload: ViewQuery,
    success: Segments,
    error: InvalidQuery,
  }),
  /** Where a task lives, for handing to an editor. Unlike `Get` it does not
   * read the file, so one whose front matter is broken can still be fixed. */
  Rpc.make("Locate", {
    payload: TaskId,
    success: Schema.Struct({ file: Schema.String }),
    error: TaskNotFound,
  }),
  Rpc.make("Get", {
    payload: TaskId,
    success: TaskDetail,
    error: Schema.Union([TaskNotFound, TaskParseError]),
  }),
  Rpc.make("Create", {
    payload: {
      title: Schema.String,
      tags: Schema.optionalKey(Schema.Array(TaskTag)),
      priority: Schema.optionalKey(Schema.Int),
      body: Schema.optionalKey(Schema.String),
    },
    success: Schema.Struct(TaskId),
    error: WriteFailure,
  }),
  /** A task written out in full, front matter and body, the way its file
   * would read: what a front end gets back from an editor. */
  Rpc.make("CreateFromText", {
    payload: { text: Schema.String },
    success: Schema.Struct(TaskId),
    error: Schema.Union([TaskParseError, TaskWriteError, ConfigError]),
  }),
  Rpc.make("Update", {
    payload: {
      ...TaskId,
      title: Schema.optionalKey(Schema.String),
      priority: Schema.optionalKey(Schema.Int),
      addTags: Schema.optionalKey(Schema.Array(TaskTag)),
      removeTags: Schema.optionalKey(Schema.Array(TaskTag)),
      body: Schema.optionalKey(Schema.String),
      // Reopening has no rpc of its own, so `false` is how a task is reopened.
      closed: Schema.optionalKey(Schema.Boolean),
    },
    error: RewriteFailure,
  }),
  /** One change to many tasks, all or none: every id is found and read before
   * any file is written, so one that is missing or broken changes nothing. */
  Rpc.make("UpdateMany", {
    payload: {
      ids: Schema.Array(Schema.String),
      priority: Schema.optionalKey(Schema.Int),
      addTags: Schema.optionalKey(Schema.Array(TaskTag)),
      removeTags: Schema.optionalKey(Schema.Array(TaskTag)),
      closed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Struct({ updated: Schema.Array(Schema.String) }),
    error: RewriteFailure,
  }),
  /** Deletes the task files, all or none: every id is found before any file
   * goes, so one that is not there removes nothing. */
  Rpc.make("Remove", {
    payload: { ids: Schema.Array(Schema.String) },
    success: Schema.Struct({ removed: Schema.Array(Schema.String) }),
    error: TaskNotFound,
  }),
  Rpc.make("Close", {
    payload: TaskId,
    error: RewriteFailure,
  }),
  Rpc.make("Watch", {
    success: TaskChange,
    stream: true,
  }),
);

/** Both ends of `tatr rpc` have to agree on the framing, so it is part of the
 * contract rather than a choice each side makes. */
export const layerSerialization = RpcSerialization.layerNdjson;
