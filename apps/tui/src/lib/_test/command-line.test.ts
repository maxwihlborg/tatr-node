import { describe, expect, it } from "vitest";

import { complete, parseCommand, resolveCommand } from "../command-line.ts";

describe("resolveCommand", () => {
  it("takes a whole name or any prefix only one command starts with", () => {
    expect(resolveCommand("tag")).toEqual({ name: "tag" });
    expect(resolveCommand("t")).toEqual({ name: "tag" });
    expect(resolveCommand("p")).toEqual({ name: "priority" });
    expect(resolveCommand("re")).toEqual({ name: "reopen" });
  });

  it("names what it does not know", () => {
    expect(resolveCommand("x")).toEqual({ error: "Not a command: x" });
  });
});

describe("parseCommand", () => {
  it("reads tags, lowercased by the contract's TaskTag", () => {
    expect(parseCommand("t Bug tui")).toEqual({
      _tag: "Change",
      patch: { addTags: ["bug", "tui"] },
      done: "Tagged bug tui on",
    });
  });

  it("refuses a tag the query language could not name", () => {
    expect(parseCommand("tag no!")).toEqual({ _tag: "Invalid", message: "Not a tag: no!" });
    expect(parseCommand("untag")).toEqual({ _tag: "Invalid", message: ":untag needs a tag" });
  });

  it("takes one whole number for a priority", () => {
    expect(parseCommand("p 80")).toMatchObject({ _tag: "Change", patch: { priority: 80 } });
    for (const line of ["priority", "priority abc", "priority 1.5", "priority 1 2"]) {
      expect(parseCommand(line)._tag).toBe("Invalid");
    }
  });

  it("knows the commands that take no words", () => {
    expect(parseCommand("")).toEqual({ _tag: "Empty" });
    expect(parseCommand("d")).toEqual({ _tag: "Delete" });
    expect(parseCommand("q")).toEqual({ _tag: "Quit" });
    expect(parseCommand("close")).toMatchObject({ patch: { closed: true } });
    expect(parseCommand("open")).toMatchObject({ patch: { closed: false } });
  });
});

describe("complete", () => {
  const tags = ["active", "archive", "bug"];

  it("fills in a single match whole, with a space after it", () => {
    expect(complete("ta", tags, null)).toEqual({ text: "tag ", cycle: null });
    expect(complete("t b", tags, null)).toEqual({ text: "t bug ", cycle: null });
  });

  it("fills in several matches as far as they agree", () => {
    expect(complete("tag ac", ["active", "action"], null)).toEqual({
      text: "tag acti",
      cycle: null,
    });
  });

  it("steps through the matches once they agree no further", () => {
    const first = complete("tag a", tags, null);
    expect(first).toEqual({ text: "tag active", cycle: { before: "tag ", prefix: "a", index: 0 } });
    expect(complete(first!.text, tags, first!.cycle)).toEqual({
      text: "tag archive",
      cycle: { before: "tag ", prefix: "a", index: 1 },
    });
  });

  it("only completes tags after :tag and :untag", () => {
    expect(complete("close a", tags, null)).toBeNull();
    expect(complete("u ar", tags, null)).toEqual({ text: "u archive ", cycle: null });
  });
});
