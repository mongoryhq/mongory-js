/**
 * Layer: compile (AST tree builder & built-in operator registry)
 *
 * Compiles normalized condition documents into a runtime `MatcherNode` tree:
 * - Registers all built-in operator builders (`BUILTIN_BUILDERS`)
 * - Builds hash conditions (`buildHashCondition`) and literals (`buildLiteral`)
 * - Injects lazy `buildArrayRecord` thunks into `LiteralNode`/`ExtLiteralNode`
 */

import { CompileConfig } from "../config.js";
import { EqConvNode, EqNode } from "../match/compare_semantic.js";
import { AllOfNode, AnyOfNode } from "../match/composite.js";
import { ExtLiteralNode, LiteralNode } from "../match/field.js";
import { ConvValueNode, MatcherNode, sortByPriority } from "../match/node.js";
import { RegexNode } from "../match/regex.js";
import { Condition } from "../types.js";
import { isPlainObject } from "../utils/guards.js";
import { setOwnProp, sortedOwnKeys } from "../utils/object.js";
import { parseIndexKey } from "../utils/path.js";
import { cloneStatelessRegExp } from "../utils/regex.js";
import { CompileContext, OperatorBuilder, TreeBuilderHooks, invalidCondition } from "./context.js";
import { buildFieldNode } from "./negations.js";
import { buildElemMatchNode, registerArrayOperators } from "./operators/array.js";
import { buildEqNode, buildNullNode, registerCompareOperators } from "./operators/compare.js";
import { registerCompositeOperators } from "./operators/composite.js";
import { buildCustomOpNode } from "./operators/custom.js";
import { registerExistenceOperators } from "./operators/existence.js";
import { registerInclusionOperators } from "./operators/inclusion.js";
import { buildRegexNode } from "./operators/regex.js";

const BUILTIN_BUILDERS = new Map<string, OperatorBuilder>();
registerCompareOperators(BUILTIN_BUILDERS);
registerInclusionOperators(BUILTIN_BUILDERS);
registerExistenceOperators(BUILTIN_BUILDERS);
registerCompositeOperators(BUILTIN_BUILDERS);
registerArrayOperators(BUILTIN_BUILDERS);

const ELEMENT_OPERATORS = new Set(["$gt", "$gte", "$lt", "$lte", "$regex"]);

function hasDirectCustomOperator(
  condition: unknown,
  customOperators: ReadonlyMap<string, unknown>,
): boolean {
  if (customOperators.size === 0 || !isPlainObject(condition)) {
    return false;
  }
  for (const key of Object.keys(condition)) {
    if (customOperators.has(key)) {
      return true;
    }
    if (key === "$not") {
      if (hasDirectCustomOperator(condition[key], customOperators)) {
        return true;
      }
    } else if ((key === "$and" || key === "$or" || key === "$nor") && Array.isArray(condition[key])) {
      for (const item of condition[key]) {
        if (hasDirectCustomOperator(item, customOperators)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function buildLiteral(ctx: CompileContext, condition: unknown): MatcherNode {
  let dispatched: MatcherNode;
  if (isPlainObject(condition)) {
    dispatched = buildHashCondition(ctx, condition as Condition);
  } else if (condition instanceof RegExp) {
    const node = ctx.addNodeMatcher(new RegexNode(cloneStatelessRegExp(condition)));
    dispatched = ctx.hasConverters() ? new ConvValueNode(ctx.cfg, node) : node;
  } else if (condition === null || condition === undefined) {
    dispatched = buildNullNode(ctx);
  } else {
    dispatched = buildEqNode(ctx, condition, false);
  }
  const extCtx = ctx.withoutLimits();
  if (!extCtx) {
    return new LiteralNode(dispatched, () => buildArrayRecord(condition, undefined));
  }
  const convertArrayContainer =
    extCtx.hasConverters() && !hasDirectCustomOperator(condition, extCtx.cfg.customOperators);
  return new ExtLiteralNode(
    dispatched,
    () => buildArrayRecord(condition, extCtx),
    extCtx.cfg,
    convertArrayContainer,
  );
}

export function buildHashCondition(ctx: CompileContext, condition: Condition): MatcherNode {
  const children: MatcherNode[] = [];
  let rawCount = 0;

  for (const key of sortedOwnKeys(condition)) {
    const customOp = ctx.cfg.customOperators.get(key);
    const builtinBuilder = ctx.builders.get(key);
    let child: MatcherNode | undefined;

    if (customOp) {
      const prev = ctx.enter();
      try {
        child = buildCustomOpNode(ctx, key, customOp, condition[key]);
      } finally {
        ctx.leave(prev);
      }
    } else if (key === "$options") {
      if (Object.hasOwn(condition, "$regex")) {
        continue;
      }
      throw invalidCondition("$options needs a sibling $regex");
    } else if (key === "$regex") {
      const prev = ctx.enter();
      try {
        const opts = Object.hasOwn(condition, "$options") ? condition.$options : undefined;
        child = buildRegexNode(ctx, condition[key], opts);
      } finally {
        ctx.leave(prev);
      }
    } else if (builtinBuilder) {
      const prev = ctx.enter();
      try {
        child = builtinBuilder(ctx, condition[key]);
      } finally {
        ctx.leave(prev);
      }
    } else if (key.startsWith("$")) {
      throw invalidCondition(`unknown operator ${key}`);
    } else {
      const prev = ctx.enter();
      try {
        child = buildFieldNode(ctx, key, condition[key]);
      } finally {
        ctx.leave(prev);
      }
    }

    rawCount++;
    if (child instanceof AllOfNode) {
      for (const sub of child.children) {
        children.push(sub);
      }
    } else {
      children.push(child);
    }
  }

  if (rawCount === 1) {
    if (children.length === 1) {
      return children[0];
    }
    sortByPriority(children);
    return new AllOfNode(children);
  }

  ctx.addNode();
  sortByPriority(children);
  return new AllOfNode(children);
}

function isElementOperator(key: string, value: unknown): boolean {
  if (key === "$eq") {
    return !Array.isArray(value);
  }
  return ELEMENT_OPERATORS.has(key);
}

function splitArrayCondition(ctx: CompileContext, condition: Condition): Condition {
  const parsed: Condition = {};
  const elem: Condition = {};
  let explicitElemMatch = false;

  for (const key of sortedOwnKeys(condition)) {
    const value = condition[key];
    const isIndex = parseIndexKey(key) !== undefined;
    const customOp = ctx.cfg.customOperators.get(key);
    const isBuiltin = ctx.builders.has(key);

    if (isIndex) {
      setOwnProp(parsed, key, value);
    } else if (key === "$elemMatch") {
      if (isPlainObject(value)) {
        explicitElemMatch = true;
        for (const ek of sortedOwnKeys(value)) {
          setOwnProp(elem, ek, value[ek]);
        }
      } else {
        setOwnProp(parsed, key, value);
      }
    } else if (customOp) {
      if (customOp.matchElements) {
        setOwnProp(elem, key, value);
      } else {
        setOwnProp(parsed, key, value);
      }
    } else if (isBuiltin) {
      if (isElementOperator(key, value)) {
        setOwnProp(elem, key, value);
      } else {
        setOwnProp(parsed, key, value);
      }
    } else {
      setOwnProp(elem, key, value);
    }
  }

  // An explicit $elemMatch still needs an element, even when its condition is empty.
  if (explicitElemMatch || Object.keys(elem).length > 0) {
    setOwnProp(parsed, "$elemMatch", elem);
  }
  return parsed;
}

function buildArrayRecord(condition: unknown, existingCtx: CompileContext | undefined): MatcherNode {
  const ctx = existingCtx ?? new CompileContext(new CompileConfig(), TREE_HOOKS, BUILTIN_BUILDERS, false);
  ctx.fieldDepth = 1;
  const children: MatcherNode[] = [];

  if (Array.isArray(condition)) {
    children.push(
      ctx.hasConverters() ? new EqConvNode(condition, ctx.cfg, false) : new EqNode(condition, false),
    );
  }

  let child: MatcherNode;
  if (isPlainObject(condition)) {
    child = buildHashCondition(ctx, splitArrayCondition(ctx, condition as Condition));
  } else if (condition instanceof RegExp) {
    child = buildElemMatchNode(ctx, { $regex: condition });
  } else if (condition === null || condition === undefined) {
    child = buildElemMatchNode(ctx, { $eq: null });
  } else {
    child = buildElemMatchNode(ctx, { $eq: condition });
  }

  children.push(child);
  if (children.length === 1) {
    return children[0];
  }
  sortByPriority(children);
  return new AnyOfNode(children);
}

const TREE_HOOKS: TreeBuilderHooks = {
  buildHashCondition,
  buildLiteral,
};

export function compileRoot(cfg: CompileConfig, doc: Condition): MatcherNode {
  const ctx = new CompileContext(cfg, TREE_HOOKS, BUILTIN_BUILDERS, true);
  return buildHashCondition(ctx, doc);
}
