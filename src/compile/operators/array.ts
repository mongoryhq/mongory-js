/**
 * Layer: compile — array operator builders (`$elemMatch`, `$every`, `$size`)
 */

import { ArrayElementsNode, SizeNode } from "../../match/array.js";
import { MatcherNode } from "../../match/node.js";
import { Condition } from "../../types.js";
import { describeType, isPlainObject } from "../../utils/guards.js";
import { CompileContext, OperatorBuilder, invalidCondition } from "../context.js";

function buildElementCondition(ctx: CompileContext, operator: string, condition: unknown): MatcherNode {
  if (!isPlainObject(condition)) {
    throw invalidCondition(`${operator} needs an object, got ${describeType(condition)}`);
  }
  ctx.addNode();
  const savedField = ctx.resetField();
  try {
    return ctx.hooks.buildHashCondition(ctx, condition as Condition);
  } finally {
    ctx.restoreField(savedField);
  }
}

export function buildElemMatchNode(ctx: CompileContext, condition: unknown): MatcherNode {
  const inner = buildElementCondition(ctx, "$elemMatch", condition);
  return new ArrayElementsNode("ElemMatch", inner, true);
}

export function registerArrayOperators(registry: Map<string, OperatorBuilder>): void {
  registry.set("$elemMatch", buildElemMatchNode);
  registry.set("$every", (ctx, condition) => {
    const inner = buildElementCondition(ctx, "$every", condition);
    return new ArrayElementsNode("Every", inner, false);
  });
  registry.set("$size", (ctx, condition) => {
    ctx.addNode();
    const inner = ctx.hooks.buildLiteral(ctx, condition);
    return new SizeNode(inner);
  });
}
