/**
 * Layer: compile (public compile & one-shot match entrypoints)
 *
 * Bridges option resolution -> condition normalization -> AST compilation
 * -> immutable runtime `Matcher`.
 */

import { CompileOption } from "../config.js";
import { Matcher } from "../match/matcher.js";
import { resolveCompileConfig } from "../options.js";
import { ConditionInput } from "../types.js";
import { convertRootCondition } from "./normalize.js";
import { compileRoot } from "./tree.js";

/**
 * Compiles a Mongory condition once into an immutable {@link Matcher}.
 */
export function compileMatcher(
  condition?: ConditionInput,
  ...options: Array<CompileOption | null | undefined>
): Matcher {
  const cfg = resolveCompileConfig(options);
  const doc = convertRootCondition(condition, cfg);
  const root = compileRoot(cfg, doc);
  return Matcher._fromRoot(root);
}

/**
 * Convenience one-shot compile and evaluate helper.
 */
export function matchCondition(
  condition: ConditionInput,
  record: unknown,
  ...options: Array<CompileOption | null | undefined>
): boolean {
  return compileMatcher(condition, ...options).match(record);
}
