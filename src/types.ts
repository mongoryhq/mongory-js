/**
 * Sentinel representing a field that is absent from its parent container.
 * Used internally for strict `$exists` / `$eq: null` / `$ne: null` distinction
 * and accepted as a return value from `withFieldResolver` to hide a field.
 */
export const MISSING: unique symbol = Symbol("mongory.missing");

export type Missing = typeof MISSING;

type ComparableValue<V> = V extends number | bigint
  ? number | bigint
  : V extends ReadonlyArray<infer E>
    ? V | ComparableValue<E>
    : V;

export type FieldCondition<V> =
  | ComparableValue<V>
  | null
  | RegExp
  | {
      $eq?: ComparableValue<V> | null;
      $ne?: ComparableValue<V> | null;
      $gt?: ComparableValue<V>;
      $gte?: ComparableValue<V>;
      $lt?: ComparableValue<V>;
      $lte?: ComparableValue<V>;
      $in?: ReadonlyArray<unknown>;
      $nin?: ReadonlyArray<unknown>;
      $exists?: boolean;
      $present?: boolean;
      $regex?: string | RegExp;
      $options?: string;
      $not?: unknown;
      $and?: ReadonlyArray<unknown>;
      $or?: ReadonlyArray<unknown>;
      $nor?: ReadonlyArray<unknown>;
      $elemMatch?: Record<string, unknown>;
      $every?: Record<string, unknown>;
      $size?: number | Record<string, unknown>;
      [key: string]: unknown;
    };

/**
 * A Mongory query condition document.
 *
 * When a record type `T` is supplied (e.g. `mongory<User>({ age: { $gte: 18 } })`),
 * top-level keys of `T` receive editor autocomplete while dotted paths and dynamic
 * keys remain allowed.
 */
export type Condition<T = unknown> = ([T] extends [Record<string, any>]
  ? { [K in keyof T & string]?: FieldCondition<T[K]> }
  : Record<string, unknown>) & {
  $and?: ReadonlyArray<Condition<T>>;
  $or?: ReadonlyArray<Condition<T>>;
  $nor?: ReadonlyArray<Condition<T>>;
  $not?: Condition<T>;
  [key: string]: unknown;
};

/**
 * Valid inputs accepted by `mongory`, `compileMatcher`, and `matchCondition`.
 * `null` and `undefined` compile to an empty match-all condition `{}`.
 */
export type ConditionInput<T = unknown> = Condition<T> | null | undefined;

/**
 * Result returned by `Matcher.trace`.
 */
export interface TraceResult {
  matched: boolean;
  trace: string;
}

/**
 * Evaluation outcome for a node in {@link TraceNode}.
 */
export type TraceStatus = "pass" | "fail" | "skip";

/**
 * Structural node kind emitted by `explainTree()` and `traceTree()`.
 */
export type MatcherNodeKind =
  | "and"
  | "or"
  | "nor"
  | "not"
  | "field"
  | "elemMatch"
  | "every"
  | "element"
  | "size"
  | "operator"
  | "custom"
  | "skip";

/**
 * Structured compiled AST node returned by `Matcher.explainTree()`.
 */
export interface ExplainNode {
  kind: Exclude<MatcherNodeKind, "element" | "skip">;
  label: string;
  priority: number;
  order?: number;
  operator?: string;
  field?: string;
  detail?: string;
  children: ExplainNode[];
}

/**
 * Structured evaluation trace node returned inside {@link TraceTreeResult}.
 */
export interface TraceNode {
  kind: MatcherNodeKind;
  status: TraceStatus;
  label: string;
  priority: number;
  order?: number;
  operator?: string;
  field?: string;
  index?: number;
  skippedCount?: number;
  valueText?: string;
  value?: unknown;
  exists?: boolean;
  detail?: string;
  children: TraceNode[];
}

/**
 * Result returned by `Matcher.traceTree`.
 */
export interface TraceTreeResult {
  matched: boolean;
  tree: TraceNode;
}

/**
 * Constructor type helper for `withConverter`, `withField`, and `withFieldResolver`.
 */
export type Constructor<T extends object = object> = abstract new (...args: never[]) => T;

/**
 * Predicate guard matching a specific runtime type `T`.
 */
export type TypeGuard<T> = (value: unknown) => value is T;

/**
 * Custom operator evaluation predicate.
 *
 * When `exists` is `false`, the field is missing from its parent container and
 * `value` is `undefined`. When `exists` is `true`, `value` preserves the raw
 * record value.
 */
export type Predicate = (value: unknown, exists: boolean) => boolean;

/**
 * Compile-scoped custom operator definition registered via `withOperator`.
 */
export interface CustomOperator {
  /**
   * Validates and compiles the raw operator argument once at `compile` time,
   * returning a pure match predicate.
   */
  compile: (arg: unknown) => Predicate;
  /**
   * When `true`, implicit array matching applies this operator element-by-element
   * (like `$gt`) instead of passing the whole array (like `$size`).
   */
  matchElements?: boolean;
  /**
   * Sibling evaluation priority weight inside conjunctions (`<= 0` defaults to `3`).
   */
  priority?: number;
}

export const DEFAULT_MAX_DEPTH = 64;
export const DEFAULT_MAX_NODES = 4096;
