import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, PlatformError, Stream } from "effect";

import { encode, encodeNew, frontMatter, parse, parseFull, parseFullText } from "../codec.ts";

const linesOf = (text: string) => Stream.splitLines(Stream.succeed(text));

describe("frontMatter", () => {
  it.effect("reads no further than the closing fence", () =>
    Effect.gen(function* () {
      const lines = Stream.concat(
        linesOf("---\ntitle: a\n---\nbody"),
        Stream.fail("read past the front matter"),
      );

      expect(yield* frontMatter(lines)).toBe("title: a");
    }),
  );

  it.effect("fails on a missing or an unclosed fence", () =>
    Effect.gen(function* () {
      const missing = yield* Effect.flip(frontMatter(linesOf("title: a\n")));
      const unclosed = yield* Effect.flip(frontMatter(linesOf("---\ntitle: a\n")));

      expect(missing._tag).toBe("NoSuchElementError");
      expect(unclosed._tag).toBe("NoSuchElementError");
    }),
  );
});

describe("parse", () => {
  it.effect("decodes the front matter of held text", () =>
    Effect.gen(function* () {
      const info = yield* parse("---\ntitle: held\npriority: 70\n---\n");

      expect(info.title).toBe("held");
      expect(info.priority).toBe(70);
    }),
  );
});

describe("parseFull", () => {
  it.effect("hands back the body as it was, so encode writes the text back unchanged", () =>
    Effect.gen(function* () {
      const text = "---\ntitle: kept\npriority: 50\nowner: me\n---\n\nsome body\n\n  indented\n";
      const { info, body } = yield* parseFullText("t", text);

      expect(body).toBe("\nsome body\n\n  indented\n");
      expect(yield* encode("t", info, body)).toBe(text);
    }),
  );

  it.effect("says what is wrong with the text", () =>
    Effect.gen(function* () {
      const none = yield* Effect.flip(parseFullText("t", "no fence\n"));
      const open = yield* Effect.flip(parseFullText("t", "---\ntitle: a\n"));
      const yaml = yield* Effect.flip(parseFullText("t", "---\ntitle: [\n---\n"));

      expect(none.reason).toMatchObject({ _tag: "Invalid", message: "No yaml frontmatter" });
      expect(open.reason).toMatchObject({ _tag: "Invalid", message: "No closing frontmatter" });
      expect(yaml.reason._tag).toBe("YamlParseError");
    }),
  );

  it.effect("names the task by its label when the source fails", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        parseFull(
          "DCCX0000000000",
          Stream.fail(
            PlatformError.systemError({ _tag: "NotFound", module: "Test", method: "read" }),
          ),
        ),
      );

      expect(err.file).toBe("DCCX0000000000");
      expect(err.reason._tag).toBe("PlatformError");
    }),
  );
});

describe("encodeNew", () => {
  it.effect("fills in the defaults and sets the body off by blank lines", () =>
    Effect.gen(function* () {
      const text = yield* encodeNew("t", {
        title: "fresh",
        tags: Option.none(),
        priority: Option.none(),
        body: Option.some("  the body  "),
      });

      expect(text).toBe("---\ntitle: fresh\npriority: 50\n---\n\nthe body\n\n\n");
    }),
  );
});
