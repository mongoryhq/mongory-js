/**
 * Layer: compile — comparison operator builders (`$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`)
 *
 * Selects primitive fast-path nodes (`src/match/compare_fast.ts`) when safe,
 * falling back to general semantic or converter-aware nodes (`src/match/compare_semantic.ts`).
 */

import {
  EqScalarNode,
  OrderDateNode,
  OrderNumberNode,
  OrderStringNode,
} from "../../match/compare_fast.js";
import {
  EqConvNode,
  EqNode,
  NullConvNode,
  NullNode,
  OrderKind,
  OrderNode,
} from "../../match/compare_semantic.js";
import { NotNode } from "../../match/composite.js";
import { ConvValueNode, MatcherNode } from "../../match/node.js";
import { CompileContext, OperatorBuilder } from "../context.js";

/** Compiles a null condition, converting record values first when converters are registered. */
export function buildNullNode(ctx: CompileContext): MatcherNode {
  return ctx.addNodeMatcher(ctx.hasConverters() ? new NullConvNode(ctx.cfg) : new NullNode());
}

export function buildEqNode(ctx: CompileContext, condition: unknown, negate = false): MatcherNode {
  if (ctx.hasConverters()) {
    return ctx.addNodeMatcher(new EqConvNode(condition, ctx.cfg, negate));
  }
  if (
    typeof condition === "string" ||
    typeof condition === "boolean" ||
    (typeof condition === "number" && !Number.isNaN(condition))
  ) {
    return ctx.addNodeMatcher(new EqScalarNode(condition, negate));
  }
  return ctx.addNodeMatcher(new EqNode(condition, negate));
}

function makeOrderBuilder(kind: OrderKind): OperatorBuilder {
  return (ctx, condition) => {
    let raw: MatcherNode;
    if (typeof condition === "number" && !Number.isNaN(condition)) {
      raw = new OrderNumberNode(kind, condition);
    } else if (typeof condition === "string") {
      raw = new OrderStringNode(kind, condition);
    } else if (condition instanceof Date && !Number.isNaN(condition.getTime())) {
      raw = new OrderDateNode(kind, condition);
    } else {
      raw = new OrderNode(kind, condition);
    }
    const node = ctx.addNodeMatcher(raw);
    if (ctx.hasConverters()) {
      return new ConvValueNode(ctx.cfg, node);
    }
    return node;
  };
}

export function registerCompareOperators(registry: Map<string, OperatorBuilder>): void {
  registry.set("$eq", (ctx, cond) =>
    cond === null || cond === undefined ? buildNullNode(ctx) : buildEqNode(ctx, cond, false),
  );
  registry.set("$ne", (ctx, cond) => {
    if (cond === null || cond === undefined) {
      // Not lifted here (e.g. under $not or $elemMatch): negate the null condition.
      ctx.addNode();
      return new NotNode(buildNullNode(ctx));
    }
    return buildEqNode(ctx, cond, true);
  });
  registry.set("$gt", makeOrderBuilder(OrderKind.Gt));
  registry.set("$gte", makeOrderBuilder(OrderKind.Gte));
  registry.set("$lt", makeOrderBuilder(OrderKind.Lt));
  registry.set("$lte", makeOrderBuilder(OrderKind.Lte));
}
