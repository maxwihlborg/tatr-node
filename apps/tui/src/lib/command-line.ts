import { TaskTag } from "@tatr-node/contract";
import { Option, Schema, Trie } from "effect";

import type { TaskChangePatch } from "../services/index.ts";

/** What repeated `tab` steps through once the common prefix is filled in. */
export const Cycle = Schema.Struct({
  before: Schema.String,
  prefix: Schema.String,
  index: Schema.Number,
});
export type Cycle = typeof Cycle.Type;

export type Command =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Quit" }
  | { readonly _tag: "Delete" }
  | { readonly _tag: "Invalid"; readonly message: string }
  | { readonly _tag: "Change"; readonly patch: TaskChangePatch; readonly done: string };

export const commandNames = [
  "tag",
  "untag",
  "priority",
  "close",
  "open",
  "reopen",
  "delete",
  "quit",
] as const;
type CommandName = (typeof commandNames)[number];
const commandTrie = Trie.fromIterable<string>(commandNames.map((name) => [name, name]));

/** A name as vim reads one: whole, or any prefix only one command starts with. */
export const resolveCommand = (
  name: string,
): { readonly name: CommandName } | { readonly error: string } => {
  if (Trie.has(commandTrie, name)) return { name: name as CommandName };
  const matches = [...Trie.keysWithPrefix(commandTrie, name)];
  if (matches.length === 1) return { name: matches[0] as CommandName };
  return {
    error:
      matches.length === 0
        ? `Not a command: ${name}`
        : `Ambiguous: ${name} could be ${matches.join(", ")}`,
  };
};

const commonPrefix = (words: ReadonlyArray<string>) =>
  words.reduce((prefix, word) => {
    let length = 0;
    while (length < prefix.length && prefix[length] === word[length]) length++;
    return prefix.slice(0, length);
  });

/**
 * Completes the word being typed, the way a shell does: one match is filled in
 * whole, several are filled in as far as they agree, and once they agree no
 * further each `tab` steps to the next of them.
 */
export const complete = (
  text: string,
  tags: ReadonlyArray<string>,
  cycle: Cycle | null,
): { text: string; cycle: Cycle | null } | null => {
  const at = text.lastIndexOf(" ") + 1;
  const before = text.slice(0, at);
  const word = text.slice(at);
  const [first] = before.trim().split(/\s+/).filter(Boolean);
  const resolved = first === undefined ? undefined : resolveCommand(first);
  const pool =
    first === undefined
      ? commandTrie
      : resolved !== undefined &&
          "name" in resolved &&
          (resolved.name === "tag" || resolved.name === "untag")
        ? Trie.fromIterable(tags.map((tag) => [tag, tag] as const))
        : null;

  if (pool === null) return null;

  if (cycle !== null && cycle.before === before) {
    const matches = [...Trie.keysWithPrefix(pool, cycle.prefix)].sort();
    const index = (cycle.index + 1) % matches.length;
    return { text: before + matches[index]!, cycle: { ...cycle, index } };
  }

  const matches = [...Trie.keysWithPrefix(pool, word)].sort();
  if (matches.length === 0) return null;
  if (matches.length === 1) return { text: `${before}${matches[0]} `, cycle: null };

  const common = commonPrefix(matches);
  return common.length > word.length
    ? { text: before + common, cycle: null }
    : { text: before + matches[0], cycle: { before, prefix: word, index: 0 } };
};

/** A command line, read as a vim one is: a name and the words after it. */
export const parseCommand = (line: string): Command => {
  const [typed, ...words] = line.trim().split(/\s+/).filter(Boolean);
  if (typed === undefined) return { _tag: "Empty" };

  const resolved = resolveCommand(typed);
  if ("error" in resolved) return { _tag: "Invalid", message: resolved.error };
  const { name } = resolved;

  switch (name) {
    case "priority": {
      const [value, ...rest] = words;
      const priority = Number(value);

      return value === undefined || rest.length > 0 || !Number.isInteger(priority)
        ? { _tag: "Invalid", message: ":priority takes one whole number" }
        : { _tag: "Change", patch: { priority }, done: `Set priority ${priority} on` };
    }
    case "delete":
      return { _tag: "Delete" };
    case "quit":
      return { _tag: "Quit" };
    case "close":
      return { _tag: "Change", patch: { closed: true }, done: "Closed" };
    case "open":
    case "reopen":
      return { _tag: "Change", patch: { closed: false }, done: "Reopened" };
    case "tag":
    case "untag": {
      const tags = words.map((word) => Schema.decodeUnknownOption(TaskTag)(word));
      const bad = words.filter((_, i) => Option.isNone(tags[i]!));

      if (words.length === 0) return { _tag: "Invalid", message: `:${name} needs a tag` };
      if (bad.length > 0) return { _tag: "Invalid", message: `Not a tag: ${bad.join(", ")}` };

      const valid = tags.flatMap((tag) => (Option.isSome(tag) ? [tag.value] : []));
      return name === "tag"
        ? { _tag: "Change", patch: { addTags: valid }, done: `Tagged ${valid.join(" ")} on` }
        : { _tag: "Change", patch: { removeTags: valid }, done: `Untagged ${valid.join(" ")} on` };
    }
  }
};
