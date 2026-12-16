import { ViewDef } from "@tatr-node/contract";
import {
  Effect,
  Predicate,
  Result,
  Schema,
  SchemaGetter,
  String as Str,
  Record as Rec,
} from "effect";
import { type EncodingError, Yaml } from "effect/encoding";

/** Where the preview sits beside the list when there is room for both. */
export const PreviewPlacement = Schema.Literals(["hidden", "right", "bottom"]);
export type PreviewPlacement = typeof PreviewPlacement.Type;

const ListLike = Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)]));

const TagList = ListLike.pipe(
  Schema.decodeTo(Schema.Array(Schema.String), {
    decode: SchemaGetter.transform((value) => {
      if (Array.isArray(value)) {
        return value;
      }
      if (Predicate.isString(value)) {
        return value.split(",").map(Str.trim).filter(Str.isNonEmpty);
      }
      return [];
    }),
    encode: SchemaGetter.forbiddenEncoding,
  }),
  Schema.withDecodingDefault(Effect.succeed([])),
);

export class TuiDraftConfig extends Schema.Opaque<TuiDraftConfig>()(
  Schema.StructWithRest(
    Schema.Struct({
      title: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
      tags: TagList,
      priority: Schema.NullOr(Schema.Int).pipe(Schema.withDecodingDefault(Effect.succeed(50))),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
) {
  static intoMatter({
    title,
    tags,
    priority,
    ...rest
  }: TuiDraftConfig): Effect.Effect<string, EncodingError.EncodingError> {
    function print(key: string, value: string | number) {
      if (Predicate.isNumber(value)) {
        return Result.map(Yaml.stringify({ [key]: value }), (n) => n.trimEnd());
      }
      const str = String(value).trim();
      if (Str.isEmpty(str)) {
        return Result.succeed(`${key}:`);
      }
      return Result.map(Yaml.stringify({ [key]: str }), (n) => n.trimEnd());
    }

    return Effect.fromResult(
      Result.gen(function* () {
        const lines: string[] = [];

        lines.push(yield* print("title", title ?? ""));
        lines.push(yield* print("tags", tags.join(", ")));
        lines.push(yield* print("priority", priority ?? 50));

        if (!Rec.isEmptyRecord(rest)) {
          lines.push(yield* Result.map(Yaml.stringify(rest), (n) => n.trimEnd()));
        }

        return lines.join("\n");
      }),
    );
  }
}

export class TuiConfig extends Schema.Class<TuiConfig>("TuiConfig")({
  views: Schema.Array(ViewDef).pipe(
    Schema.withDecodingDefault(Effect.sync(() => [{ name: "Tasks", status: "open" as const }])),
  ),
  preview: PreviewPlacement.pipe(Schema.withDecodingDefault(Effect.succeed("right"))),
  draft: TuiDraftConfig.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}) {}
