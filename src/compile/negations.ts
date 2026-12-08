/**
 * Layer: compile (field compilation & MongoDB null-negation lifting)
 *
 * Compiles field conditions into `FieldNode`/`ExtFieldNode`, lifting nested
 * null negations (`$ne: null`, `$nin` containing `null`) out to `NotNode` over
 * the full field path so missing parents and arrays match MongoDB semantics.
 */

import { AllOfNode, NotNode } from "../match/composite.js";
import { ExtFieldNode, FieldNode } from "../match/field.js";
import { MatcherNode, sortByPriority } from "../match/node.js";
import { Condition } from "../types.js";
import { isFieldContainer, isObject, isPlainObject } from "../utils/guards.js";
import { setOwnProp, sortedOwnKeys } from "../utils/object.js";
import { parseIndexKey } from "../utils/path.js";
import { CompileContext } from "./context.js";

/**
 * Compiles a field condition. Null negations (`$ne: null`, `$nin` with a null item), including
 * ones nested under sub-fields, are lifted out and compiled as the negation of their positive
 * form over the whole field path, so missing parents and arrays along the path behave as in
 * MongoDB. Other negative operators are compiled in place.
 */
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
