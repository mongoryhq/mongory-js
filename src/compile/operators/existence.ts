/**
 * Layer: compile — existence & presence operator builders (`$exists`, `$present`)
 */

import { BoolOperatorNode } from "../../match/existence.js";
import { ConvValueNode, MatcherNode } from "../../match/node.js";
import { MISSING } from "../../types.js";
import { isPresent } from "../../utils/compare.js";
import { describeType } from "../../utils/guards.js";
import { CompileContext, OperatorBuilder, invalidCondition } from "../context.js";

function buildBoolOperator(
  operator: "$exists" | "$present",
  opLabel: string,
  useConverter: boolean,
  predicate: (record: unknown, want: boolean) => boolean,
): OperatorBuilder {
  return (ctx: CompileContext, condition: unknown): MatcherNode => {
    if (typeof condition !== "boolean") {
      throw invalidCondition(`${operator} needs a boolean, got ${describeType(condition)}`);
    }
    const node = ctx.addNodeMatcher(new BoolOperatorNode(opLabel, operator, condition, predicate));
    if (useConverter && ctx.hasConverters()) {
      return new ConvValueNode(ctx.cfg, node);
    }
    return node;
  };
}

export function registerExistenceOperators(registry: Map<string, OperatorBuilder>): void {
  registry.set(
    "$exists",
    buildBoolOperator("$exists", "Exists", false, (record, want) => (record !== MISSING && record !== undefined) === want),
  );
  registry.set(
    "$present",
    buildBoolOperator("$present", "Present", true, (record, want) => isPresent(record) === want),
  );
}
