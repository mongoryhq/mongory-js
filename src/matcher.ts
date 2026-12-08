import { CompileOption } from "./config.js";
import { Matcher } from "./match/matcher.js";
import { compileRoot } from "./node.js";
import { convertRootCondition } from "./normalize.js";
import { resolveCompileConfig } from "./options.js";
import { ConditionInput } from "./types.js";

export { Matcher };

export function compileMatcher(
  condition?: ConditionInput,
  ...options: Array<CompileOption | null | undefined>
): Matcher {
  const cfg = resolveCompileConfig(options);
  const doc = convertRootCondition(condition, cfg);
  const root = compileRoot(cfg, doc);
  return Matcher._fromRoot(root);
}

export function matchCondition(
  condition: ConditionInput,
  record: unknown,
  ...options: Array<CompileOption | null | undefined>
): boolean {
  return compileMatcher(condition, ...options).match(record);
}
