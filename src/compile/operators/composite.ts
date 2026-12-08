/**
 * Layer: compile — composite operator builders (`$and`, `$or`, `$nor`, `$not`)
 */

import { AllOfNode, AnyOfNode, NoneOfNode, NotNode } from "../../match/composite.js";
import { MatcherNode, sortByPriority } from "../../match/node.js";
import { Condition } from "../../types.js";
import { describeType, isPlainObject } from "../../utils/guards.js";
import { CompileContext, OperatorBuilder, invalidCondition } from "../context.js";

function buildConditionList(ctx: CompileContext, operator: string, condition: unknown): MatcherNode[] {
  if (!Array.isArray(condition)) {
    throw invalidCondition(`${operator} needs an array, got ${describeType(condition)}`);
  }
  ctx.addNode();
  const children: MatcherNode[] = [];
  for (let i = 0; i < condition.length; i++) {
    const item = condition[i];
    if (!isPlainObject(item)) {
      throw invalidCondition(`${operator} needs an array of objects, got ${describeType(item)}`);
    }
    children.push(ctx.hooks.buildHashCondition(ctx, item as Condition));
  }
  sortByPriority(children);
  return children;
}

export function registerCompositeOperators(registry: Map<string, OperatorBuilder>): void {
  registry.set("$and", (ctx, condition) => {
    const children = buildConditionList(ctx, "$and", condition);
    const flat: MatcherNode[] = [];
    for (const child of children) {
      if (child instanceof AllOfNode) {
        for (const sub of child.children) {
          flat.push(sub);
        }
      } else {
        flat.push(child);
      }
    }
    sortByPriority(flat);
    return new AllOfNode(flat);
  });

  registry.set("$or", (ctx, condition) => {
    const children = buildConditionList(ctx, "$or", condition);
    return new AnyOfNode(children);
  });

  registry.set("$nor", (ctx, condition) => {
    const children = buildConditionList(ctx, "$nor", condition);
    return new NoneOfNode(children);
  });

  registry.set("$not", (ctx, condition) => {
    ctx.addNode();
    const inner = ctx.hooks.buildLiteral(ctx, condition);
    return new NotNode(inner);
  });
}
