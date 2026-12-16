/**
 * Layer: compile (condition normalization & dotted-key expansion)
 *
 * Normalizes raw user condition objects before AST construction:
 * - Rejects circular references & enforces `maxDepth`
 * - Expands dotted keys (`"a.b": 1`) and lifts collisions into `$and`
 * - Snapshots RegExp/Date values and applies registered converters once
 */

import { CompileConfig } from "../config.js";
import { MongoryInvalidConditionError, MongoryLimitExceededError } from "../errors.js";
import { Condition } from "../types.js";
import { valuesEqual } from "../utils/compare.js";
import { describeType, isPlainObject } from "../utils/guards.js";
import { setOwnProp, sortedOwnKeys } from "../utils/object.js";
import { expandParts, splitKey } from "../utils/path.js";
import { cloneStatelessRegExp } from "../utils/regex.js";

export function checkDepthLimit(depth: number, maxDepth: number): void {
  if (maxDepth > 0 && depth > maxDepth) {
    throw new MongoryLimitExceededError(
      `mongory: invalid condition: condition depth ${depth} exceeds max depth ${maxDepth}`,
    );
  }
}

/**
 * Merges a single dotted-path expansion object `src` into `dst`.
 * Disjoint sub-objects merge recursively; leaf collisions return the residual
 * branch so the caller appends it to `$and` instead of silently overwriting.
 */
export function mergeExpandedNode(dst: Condition, src: Condition): Condition | undefined {
  let residual: Condition | undefined;
  for (const k of sortedOwnKeys(src)) {
    const sv = src[k];
    if (!Object.hasOwn(dst, k)) {
      setOwnProp(dst, k, sv);
      continue;
    }
    const dv = dst[k];
    if (valuesEqual(dv, sv)) {
      continue;
    }
    if (isPlainObject(dv) && isPlainObject(sv)) {
      const subResidual = mergeExpandedNode(dv, sv);
      if (subResidual) {
        residual ??= {};
        setOwnProp(residual, k, subResidual);
      }
      continue;
    }
    residual ??= {};
    setOwnProp(residual, k, sv);
  }
  return residual;
}

/**
 * Normalizes a top-level condition document:
 * - `null` / `undefined` -> `{}`
 * - Non-document -> throws `MongoryInvalidConditionError`
 * - Rejects circular object/array references
 * - Expands dotted keys while converting leaf collisions into `$and`
 * - Applies registered converters to non-custom-op values once
 * - Enforces `maxDepth`
 */
export function convertRootCondition(condition: unknown, cfg: CompileConfig): Condition {
  if (condition === null || condition === undefined) {
    return {};
  }
  const seen = new Set<object>();
  let target: unknown = condition;
  if (cfg.hasConverters()) {
    target = cfg.applyConverter(condition);
    if (target === null || target === undefined) {
      return {};
    }
  }
  if (!isPlainObject(target)) {
    throw new MongoryInvalidConditionError(
      `mongory: invalid condition: condition must be a plain object, got ${describeType(condition)}`,
    );
  }
  if (Object.keys(target).length === 0) {
    return {};
  }
  return normalizeConditionObject(target, 0, cfg, cfg.hasConverters(), seen);
}

function normalizeConditionObject(
  obj: Record<string, unknown>,
  depth: number,
  cfg: CompileConfig,
  applyConv: boolean,
  seen: Set<object>,
): Condition {
  if (seen.has(obj)) {
    throw new MongoryInvalidConditionError("mongory: invalid condition: condition contains a cyclic reference");
  }
  seen.add(obj);
  try {
    const out: Condition = {};
    const conflicts: Condition[] = [];

    for (const key of sortedOwnKeys(obj)) {
      const parts = splitKey(key);
      const nextDepth = depth + parts.length;
      checkDepthLimit(nextDepth, cfg.maxDepth);

      const lastKey = parts[parts.length - 1];
      const rawVal = obj[key];
      let val: unknown;
      if (cfg.customOperators.has(lastKey)) {
        // Custom operators receive raw caller arguments intact (B1 invariant).
        val = rawVal;
      } else {
        val = normalizeValue(rawVal, nextDepth, cfg, applyConv, seen);
      }

      const residual = mergeExpandedNode(out, expandParts(parts, val));
      if (residual) {
        conflicts.push(residual);
      }
    }

    if (conflicts.length > 0) {
      if (Object.hasOwn(out, "$and") && Array.isArray(out.$and)) {
        out.$and = [...out.$and, ...conflicts];
      } else {
        setOwnProp(out, "$and", conflicts);
      }
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

function normalizeValue(
  value: unknown,
  depth: number,
  cfg: CompileConfig,
  applyConv: boolean,
  seen: Set<object>,
): unknown {
  if (applyConv && value !== null && value !== undefined) {
    const converted = cfg.applyConverter(value);
    if (converted !== value) {
      // Apply converter at most once to avoid chained converter cycles (B1).
      return normalizeValue(converted, depth, cfg, false, seen);
    }
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (value instanceof RegExp) {
    return cloneStatelessRegExp(value);
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new MongoryInvalidConditionError("mongory: invalid condition: condition contains a cyclic reference");
    }
    seen.add(value);
    try {
      const out: unknown[] = new Array(value.length);
      for (let i = 0; i < value.length; i++) {
        const elem = value[i];
        let elemDepth = depth;
        if (isNestedContainer(elem)) {
          elemDepth = depth + 1;
          checkDepthLimit(elemDepth, cfg.maxDepth);
        }
        out[i] = normalizeValue(elem, elemDepth, cfg, applyConv, seen);
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }
  if (isPlainObject(value)) {
    return normalizeConditionObject(value, depth, cfg, applyConv, seen);
  }
  return value;
}

function isNestedContainer(value: unknown): boolean {
  if (value === null || typeof value !== "object") {
    return false;
  }
  return Array.isArray(value) || isPlainObject(value);
}
