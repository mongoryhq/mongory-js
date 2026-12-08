/**
 * Layer: compile — inclusion operator builders (`$in`, `$nin`)
 *
 * Picks the pure-string fast path (`StringInNode`) when eligible, otherwise
 * constructs `InNode` / `InConvNode`.
 */

import { StringInNode } from "../../match/inclusion_fast.js";
import { InConvNode, InNode } from "../../match/inclusion_semantic.js";
import { MatcherNode } from "../../match/node.js";
import { describeType } from "../../utils/guards.js";
import { CompileContext, OperatorBuilder, invalidCondition } from "../context.js";

function buildIn(operator: string, negate: boolean): OperatorBuilder {
  return (ctx: CompileContext, condition: unknown): MatcherNode => {
    if (!Array.isArray(condition)) {
      throw invalidCondition(`${operator} needs an array, got ${describeType(condition)}`);
    }
    ctx.addNode();
    if (!ctx.hasConverters() && condition.length > 0 && condition.every((x) => typeof x === "string")) {
      return new StringInNode(condition as string[], negate);
    }
    const base = new InNode(condition, negate);
    if (ctx.hasConverters()) {
      return new InConvNode(base, ctx.cfg);
    }
    return base;
  };
}

export function registerInclusionOperators(registry: Map<string, OperatorBuilder>): void {
  registry.set("$in", buildIn("$in", false));
  registry.set("$nin", buildIn("$nin", true));
}
