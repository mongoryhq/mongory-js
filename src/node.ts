/**
 * Layer: compile (AST tree builder & built-in operator registry)
 *
 * Compiles normalized condition documents into a runtime `MatcherNode` tree:
 * - Registers all built-in operator builders (`BUILTIN_BUILDERS`)
 * - Builds hash conditions (`buildHashCondition`) and literals (`buildLiteral`)
 * - Injects lazy `buildArrayRecord` thunks into `LiteralNode`/`ExtLiteralNode`
 */

import { CompileConfig } from "./config.js";
import { EqConvNode, EqNode } from "./match/compare_semantic.js";
import { AllOfNode, AnyOfNode, NotNode } from "./match/composite.js";
import { ExtFieldNode, ExtLiteralNode, FieldNode, LiteralNode } from "./match/field.js";
import { ConvValueNode, MatcherNode, sortByPriority } from "./match/node.js";
import { RegexNode } from "./match/regex.js";
import { Condition } from "./types.js";
import { isFieldContainer, isObject, isPlainObject } from "./utils/guards.js";
import { setOwnProp, sortedOwnKeys } from "./utils/object.js";
import { parseIndexKey } from "./utils/path.js";
import { cloneStatelessRegExp } from "./utils/regex.js";
import { CompileContext, OperatorBuilder, TreeBuilderHooks, invalidCondition } from "./compile_ctx.js";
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
  const convertArrayContainer = extCtx.hasConverters() && extCtx.cfg.customOperators.size === 0;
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

export function buildFieldNode(ctx: CompileContext, field: string, condition: unknown): MatcherNode {
  const { pos, hasPos, negs } = splitNegations(condition);
  if (negs.length === 0) {
    return buildPathFieldNode(ctx, field, condition);
  }
  // Field resolvers may turn non-array objects (e.g. a Map or class instance) into a document,
  // while leaving unhandled objects like Date/RegExp/Uint8Array as non-documents.
  const isDocument = ctx.inField()
    ? undefined
    : ctx.cfg.hasFieldHooks()
      ? (rec: unknown): boolean =>
          isFieldContainer(rec) ||
          (isObject(rec) && ctx.cfg.resolveCustomField(rec, field).handled)
      : isFieldContainer;
  const children: MatcherNode[] = [];
  if (hasPos) {
    children.push(buildPathFieldNode(ctx, field, pos));
  }
  for (const neg of negs) {
    ctx.addNode();
    children.push(new NotNode(buildPathFieldNode(ctx, field, neg), isDocument));
  }
  if (children.length === 1) {
    return children[0];
  }
  ctx.addNode();
  sortByPriority(children);
  return new AllOfNode(children);
}

/**
 * Separates null negations from a field condition. Each negation is returned in its positive
 * form, re-rooted at the field; `hasPos` is false when nothing else remains. Sub-field
 * conditions are searched recursively; operator arguments are left as is.
 */
function splitNegations(condition: unknown): { pos: unknown; hasPos: boolean; negs: unknown[] } {
  if (!isPlainObject(condition)) {
    return { pos: condition, hasPos: true, negs: [] };
  }
  const rest: Condition = {};
  const negs: unknown[] = [];
  let hasRest = false;
  for (const key of sortedOwnKeys(condition)) {
    const value = condition[key];
    if (key === "$ne" && (value === null || value === undefined)) {
      negs.push({ $eq: null });
    } else if (key === "$nin" && Array.isArray(value) && value.includes(null)) {
      negs.push({ $in: value });
    } else if (key.startsWith("$")) {
      setOwnProp(rest, key, value);
      hasRest = true;
    } else {
      const sub = splitNegations(value);
      for (const n of sub.negs) {
        const wrapped: Condition = {};
        setOwnProp(wrapped, key, n);
        negs.push(wrapped);
      }
      if (sub.hasPos) {
        setOwnProp(rest, key, sub.pos);
        hasRest = true;
      }
    }
  }
  if (negs.length === 0) {
    return { pos: condition, hasPos: true, negs };
  }
  return { pos: hasRest ? rest : undefined, hasPos: hasRest, negs };
}

/** Compiles a condition without null negations on one field. */
function buildPathFieldNode(ctx: CompileContext, field: string, condition: unknown): MatcherNode {
  ctx.addNode();
  const isNested = ctx.inField();
  ctx.enterField();
  let literal: MatcherNode;
  try {
    literal = ctx.hooks.buildLiteral(ctx, condition);
  } finally {
    ctx.leaveField();
  }
  const index = parseIndexKey(field);
  if (ctx.cfg.hasFieldHooks()) {
    return new ExtFieldNode(field, index, literal, isNested, ctx.cfg);
  }
  return new FieldNode(field, index, literal, isNested);
}
