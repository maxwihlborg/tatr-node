import type { TaskStatus } from "@tatr-node/contract";
import { Array, Data, Effect, Option, Order, Predicate, Reducer } from "effect";
import type { NonEmptyArray, NonEmptyReadonlyArray } from "effect/Array";
import { dual } from "effect/Function";

import { isSubsequence, unreachable } from "../lib/functions.ts";
import * as P from "../lib/parser.ts";
import type { Task } from "../schema.ts";
import * as Expr from "./expr.ts";

export class CompileError extends Data.TaggedError("CompileError")<{
  input: string;
  message: string;
}> {}

export function normalize(query: string | readonly string[], sep: string): string {
  return (Predicate.isString(query) ? query : query.join(sep)).trim().toLowerCase();
}

const exprParser: P.Parser<Expr.Expr> = P.buildExpressionParser(
  [
    {
      fixity: "infix",
      associativity: "left",
      parser: P.mapToken(
        P.literal(
          "!=",
          "<",
          "<=",
          "==",
          ">",
          ">=",
          "eq",
          "gt",
          "gte",
          "is",
          "isnt",
          "lt",
          "lte",
          "neq",
        ),
        (a, i) => (lhs, rhs) => {
          switch (a) {
            case ">":
            case "gt":
              return Expr.Expr.GreaterThan({ lhs, rhs, i });
            case "<":
            case "lt":
              return Expr.Expr.LessThan({ lhs, rhs, i });
            case ">=":
            case "gte":
              return Expr.Expr.GreaterThanEquals({ lhs, rhs, i });
            case "<=":
            case "lte":
              return Expr.Expr.LessThanEquals({ lhs, rhs, i });
            case "==":
            case "eq":
            case "is":
              return Expr.Expr.Equals({ lhs, rhs, i });
            case "!=":
            case "neq":
            case "isnt":
              return Expr.Expr.NotEquals({ lhs, rhs, i });
          }
        },
      ),
    },
    {
      fixity: "prefix",
      parser: P.mapToken(P.literal("not", "!"), (_, i) => (expr) => Expr.Expr.Not({ expr, i })),
    },
    {
      fixity: "infix",
      associativity: "left",
      parser: P.mapToken(
        P.literal("and", "&&", "&"),
        (_, i) => (lhs, rhs) => Expr.Expr.And({ lhs, rhs, i }),
      ),
    },
    {
      fixity: "infix",
      associativity: "left",
      parser: P.mapToken(
        P.literal("or", "||", "|"),
        (_, i) => (lhs, rhs) => Expr.Expr.Or({ lhs, rhs, i }),
      ),
    },
  ],
  () =>
    P.choice([
      P.surround(P.literalToken("("), exprParser, P.literalToken(")")),
      P.surround(P.literalToken("["), exprParser, P.literalToken("]")),
      P.mapToken(P.literal("priority", "prio"), (_, i) => Expr.Expr.Prio({ i })),
      P.mapToken(P.int, (value, i) => Expr.Expr.Int({ value, i })),
      P.mapToken(P.regex(/[.:][a-z0-9_-]+/), (tag, i) =>
        Expr.Expr.Tag({ tag: tag[0].slice(1), fuzzy: false, i }),
      ),
      P.mapToken(P.regex(/@[a-z0-9_-]+/), (tag, i) =>
        Expr.Expr.Tag({ tag: tag[0].slice(1), fuzzy: true, i }),
      ),
    ]),
);

const taskOrderParser = P.map(
  P.sepBy1(
    P.literalToken(","),
    P.buildExpressionParser<Order.Order<Task>>(
      [{ fixity: "prefix", parser: P.mapToken(P.literal("-"), () => (ord) => Order.flip(ord)) }],
      () =>
        P.mapToken(
          P.literal(
            "btime",
            "created",
            "id",
            "mod",
            "modified",
            "mtime",
            "prio",
            "priority",
            "size",
            "tags",
            "title",
          ),
          (facet) => {
            switch (facet) {
              case "title":
                return Order.mapInput(Order.String, (n) => n.info.title.toLowerCase());
              case "tags":
                return Order.mapInput(Order.Number, (n) => n.info.tags.length);
              case "mod":
              case "mtime":
              case "modified":
                return Order.mapInput(Option.makeOrder(Order.Date), (n) => n.stat.mtime);
              case "btime":
              case "created":
                return Order.mapInput(Option.makeOrder(Order.Date), (n) => n.stat.birthtime);
              case "size":
                return Order.mapInput(Order.BigInt, (n) => n.stat.size);
              case "id":
                return Order.mapInput(Order.String, (n) => n.id);
              case "prio":
              case "priority":
                return Order.mapInput(Order.Number, (n) => n.info.priority);
              default:
                unreachable(facet);
            }
          },
        ),
    ),
  ),
  (xs) => Order.combineAll(xs),
);

function interpret(root: Expr.Expr): Effect.Effect<NonEmptyReadonlyArray<Expr.Op>, P.ParseError> {
  const step2: (
    acc: Expr.Op[],
    expr: Expr.Expr,
  ) => Effect.Effect<NonEmptyArray<Expr.Op>, P.ParseError> = Effect.fnUntraced(
    function* (acc, expr) {
      switch (expr._tag) {
        case "Prio":
        case "Int":
        case "Tag": {
          acc.push(expr);

          break;
        }
        case "Not": {
          const a = yield* Expr.expectKind(expr.expr, Expr.Kind.Bool);

          yield* step2(acc, a);
          acc.push(Expr.Op.Not());

          break;
        }
        case "And":
        case "Or": {
          const a = yield* Expr.expectKind(expr.lhs, Expr.Kind.Bool);
          const b = yield* Expr.expectKind(expr.rhs, Expr.Kind.Bool);

          yield* step2(acc, a);
          yield* step2(acc, b);
          acc.push(Expr.Op.Comp({ op: Expr.compOp(expr) }));

          break;
        }
        case "LessThan":
        case "GreaterThan":
        case "LessThanEquals":
        case "GreaterThanEquals": {
          const a = yield* Expr.expectKind(expr.lhs, Expr.Kind.Int);
          const b = yield* Expr.expectKind(expr.rhs, Expr.Kind.Int);

          yield* step2(acc, a);
          yield* step2(acc, b);
          acc.push(Expr.Op.Comp({ op: Expr.compOp(expr) }));

          break;
        }
        case "Equals":
        case "NotEquals": {
          const a = expr.lhs;
          const b = yield* Expr.expectKind(expr.rhs, Expr.kindOf(a));

          yield* step2(acc, a);
          yield* step2(acc, b);
          acc.push(Expr.Op.Comp({ op: Expr.compOp(expr) }));

          break;
        }
        default: {
          unreachable(expr);
        }
      }
      return acc as NonEmptyArray<Expr.Op>;
    },
  );

  return Effect.flatMap(Expr.expectKind(root, Expr.Kind.Bool), (a) => step2([], a));
}

export const matchTag: {
  (tag: string, op: Extract<Expr.Op, { _tag: "Tag" }>): boolean;
  (op: Extract<Expr.Op, { _tag: "Tag" }>): (tag: string) => boolean;
} = dual(2, (tag: string, op: Extract<Expr.Op, { _tag: "Tag" }>): boolean =>
  op.fuzzy ? isSubsequence(op.tag, tag) : tag === op.tag,
);

export const filter: {
  (self: Task, ops: NonEmptyReadonlyArray<Expr.Op>): boolean;
  (ops: NonEmptyReadonlyArray<Expr.Op>): (self: Task) => boolean;
} = dual(2, (self: Task, ops: NonEmptyReadonlyArray<Expr.Op>): boolean => {
  const stack: number[] = [];
  for (const op of ops) {
    switch (op._tag) {
      case "Prio": {
        stack.push(self.info.priority);
        break;
      }
      case "Int": {
        stack.push(op.value);
        break;
      }
      case "Bool": {
        stack.push(op.value ? 1 : 0);
        break;
      }
      case "Tag": {
        stack.push(self.info.tags.some(matchTag(op)) ? 1 : 0);
        break;
      }
      case "Closed": {
        stack.push(self.info.closed ? 1 : 0);
        break;
      }
      case "Not": {
        stack.push(stack.pop() ? 0 : 1);
        break;
      }
      case "Comp": {
        const b = stack.pop();
        const a = stack.pop();
        if (a == null || b == null) {
          throw new Error("unreachable");
        }

        switch (op.op) {
          case "lt":
            stack.push(a < b ? 1 : 0);
            break;
          case "gt":
            stack.push(a > b ? 1 : 0);
            break;
          case "lte":
            stack.push(a <= b ? 1 : 0);
            break;
          case "gte":
            stack.push(a >= b ? 1 : 0);
            break;
          case "eq":
            stack.push(a === b ? 1 : 0);
            break;
          case "neq":
            stack.push(a !== b ? 1 : 0);
            break;
          case "and":
            stack.push(a && b ? 1 : 0);
            break;
          case "or":
            stack.push(a || b ? 1 : 0);
            break;
          default: {
            unreachable(op.op);
          }
        }
        break;
      }
      default: {
        unreachable(op);
      }
    }
  }

  return Boolean(stack.pop());
});

export function parseQuery(query: string | readonly string[]) {
  return P.runToEnd(exprParser, normalize(query, " "));
}

export function compileOrder(order: string | readonly string[]) {
  const input = normalize(order, ", ");
  return Effect.mapError(
    P.runToEnd(taskOrderParser, input),
    (err) =>
      new CompileError({
        message: err.format(input),
        input: input,
      }),
  );
}

export function compileQuery(query: string | readonly string[]) {
  const input = normalize(query, " ");
  return Effect.mapError(
    Effect.flatMap(P.runToEnd(exprParser, input), (ast) => interpret(ast)),
    (err) =>
      new CompileError({
        message: err.format(input),
        input: input,
      }),
  );
}

/** A compiled query: ops in postfix order, as `filter` runs them. */
export type Program = NonEmptyReadonlyArray<Expr.Op>;

export const always: Program = [Expr.Op.Bool({ value: true })];
export const never: Program = [Expr.Op.Bool({ value: false })];

const joined =
  (op: "and" | "or") =>
  (self: Program, that: Program): Program => {
    return [...self, ...that, Expr.Op.Comp({ op })];
  };

export const and: {
  (that: Program): (self: Program) => Program;
  (self: Program, that: Program): Program;
} = dual(2, joined("and"));

export const or: {
  (that: Program): (self: Program) => Program;
  (self: Program, that: Program): Program;
} = dual(2, joined("or"));

export const not = (self: Program): Program => [...self, Expr.Op.Not()];

/** Which tasks a `status` takes, as ops: `Op.Closed` pushes 1 for a closed task.
 * `all` constrains nothing, so it is none rather than a program. */
export function status(status: TaskStatus): Option.Option<Program> {
  switch (status) {
    case "closed": {
      return Option.some([Expr.Op.Closed()]);
    }
    case "open": {
      return Option.some(not([Expr.Op.Closed()]));
    }
    case "all": {
      return Option.none();
    }
  }
}

/** Folds from the head, so the identity only stands in for an empty collection
 * and never lands in a program built from real ones. */
const foldFromHead =
  (combine: (self: Program, that: Program) => Program, empty: Program) =>
  (collection: Iterable<Program>): Program =>
    Array.match(Array.fromIterable(collection), {
      onEmpty: () => empty,
      onNonEmpty: (programs) =>
        Array.reduce(Array.tailNonEmpty(programs), Array.headNonEmpty(programs), combine),
    });

/** Every program holds: `and`, true for none. */
export const Every = Reducer.make<Program>(and, always, foldFromHead(and, always));

/** Some program holds: `or`, false for none. */
export const Some = Reducer.make<Program>(or, never, foldFromHead(or, never));

/*
 * Constraints that may be absent, where none constrains nothing. Under `and` an
 * absent one is skipped; under `or` it takes over, since anything or everything
 * is everything. Either way no identity op lands in a program.
 */

const EveryPresent = Option.makeReducer(Every);

/** Every constraint present holds; none when none is. */
export function every(constraints: Iterable<Option.Option<Program>>): Option.Option<Program> {
  return EveryPresent.combineAll(constraints);
}

/** Some constraint holds; none, taking every task, when one of them is none. */
export function some(constraints: ReadonlyArray<Option.Option<Program>>): Option.Option<Program> {
  return Option.map(Option.all(constraints), (programs) => Some.combineAll(programs));
}

/** A constraint as a predicate: none takes every task. */
export function predicate(constraint: Option.Option<Program>): (task: Task) => boolean {
  return Option.match(constraint, {
    onNone: () => {
      return () => true;
    },
    onSome: (program) => {
      return filter(program);
    },
  });
}
