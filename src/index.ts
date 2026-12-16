import { and as mongoryAnd, nor as mongoryNor, not as mongoryNot, or as mongoryOr } from "./combinators.js";
import { compileMatcher, matchCondition } from "./compile/matcher.js";
import { Matcher } from "./match/matcher.js";
import {
  CompileOptionInput,
  withConverter,
  withField,
  withFieldResolver,
  withMaxDepth,
  withMaxNodes,
  withOperator,
  withOptions,
} from "./options.js";
import { ConditionInput, DEFAULT_MAX_DEPTH, DEFAULT_MAX_NODES, MISSING } from "./types.js";

export {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_NODES,
  MISSING,
  type Condition,
  type ConditionInput,
  type Constructor,
  type CustomOperator,
  type ExplainNode,
  type FieldCondition,
  type MatcherNodeKind,
  type Missing,
  type Predicate,
  type TraceNode,
  type TraceResult,
  type TraceStatus,
  type TraceTreeResult,
  type TypeGuard,
} from "./types.js";

export {
  MongoryError,
  MongoryInvalidConditionError,
  MongoryInvalidOptionError,
  MongoryLimitExceededError,
} from "./errors.js";

export {
  withConverter,
  withField,
  withFieldResolver,
  withMaxDepth,
  withMaxNodes,
  withOperator,
  withOptions,
  type CompileOption,
  type CompileOptionInput,
  type ConverterSpec,
  type FieldResolverSpec,
  type FieldSpec,
  type MatcherOptions,
} from "./options.js";

export { mongoryAnd, mongoryNor, mongoryNot, mongoryOr };
export { Matcher, compileMatcher, matchCondition };

function mongoryCompile<T = unknown>(
  condition?: ConditionInput<T>,
  ...options: Array<CompileOptionInput>
): Matcher<T> {
  return compileMatcher<T>(condition, ...options);
}

/**
 * Callable namespace entrypoint for idiomatic usage:
 *
 * ```ts
 * import mongory from "mongory-js";
 *
 * // Concise sift-style predicate:
 * users.filter(mongory({ age: { $gte: 18 } }));
 *
 * // Reusable matcher with options object & debugging:
 * const isAdult = mongory<User>({ age: { $gte: 18 } }, { maxDepth: 32 });
 * isAdult.traceTree(users[0]);
 * ```
 */
export const mongory = Object.assign(mongoryCompile, {
  compile: compileMatcher,
  match: matchCondition,
  and: mongoryAnd,
  or: mongoryOr,
  nor: mongoryNor,
  not: mongoryNot,
  filter: <T>(records: Iterable<T>, matcher: Matcher<T>): T[] => matcher.filter(records),
  filterLimit: <T>(records: Iterable<T>, matcher: Matcher<T>, limit: number): T[] =>
    matcher.filterLimit(records, limit),
  find: <T>(records: Iterable<T>, matcher: Matcher<T>): T | undefined => matcher.find(records),
  any: <T = unknown>(records: Iterable<T>, matcher: Matcher<T>): boolean => matcher.any(records),
  count: <T = unknown>(records: Iterable<T>, matcher: Matcher<T>): number => matcher.count(records),
  withOptions,
  withMaxDepth,
  withMaxNodes,
  withConverter,
  withField,
  withFieldResolver,
  withOperator,
  Matcher,
  MISSING,
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_NODES,
});

export default mongory;
