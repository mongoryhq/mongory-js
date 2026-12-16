/**
 * Layer: compile (public compile & one-shot match entrypoints)
 *
 * Bridges option resolution -> condition normalization -> AST compilation
 * -> callable runtime `Matcher<T>`.
 */

import { Matcher } from "../match/matcher.js";
import { CompileOptionInput, resolveCompileConfig } from "../options.js";
import { ConditionInput } from "../types.js";
import { convertRootCondition } from "./normalize.js";
import { compileRoot } from "./tree.js";

/**
 * Compiles a Mongory condition once into a callable {@link Matcher}.
 */
export function compileMatcher<T = unknown>(
  condition?: ConditionInput<T>,
  ...options: Array<CompileOptionInput>
): Matcher<T> {
  const cfg = resolveCompileConfig(options);
  const doc = convertRootCondition(condition, cfg);
  const root = compileRoot(cfg, doc);
  return Matcher._fromRoot<T>(root);
}

/**
 * Convenience one-shot compile and evaluate helper.
 */
export function matchCondition(
  condition: ConditionInput,
  record: unknown,
  ...options: Array<CompileOptionInput>
): boolean {
  return compileMatcher(condition, ...options)(record);
}
