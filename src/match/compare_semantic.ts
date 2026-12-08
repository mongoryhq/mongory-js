/**
 * Layer: match — semantic comparison matchers
 *
 * Implements general deep-equality (`EqNode`), converter-aware equality
 * (`EqConvNode`), null/missing semantics (`NullNode`, `NullConvNode`), and
 * generic multi-type ordering (`OrderNode`).
 *
 * Primitive scalar fast paths live separately in `./compare_fast.ts`.
 */

import { CompileConfig } from "../config.js";
import { ExplainNode, MISSING, TraceNode } from "../types.js";
import { compareValues, valuesEqual } from "../utils/compare.js";
import { formatValue } from "../utils/format.js";
import { isRecordObject } from "../utils/guards.js";
import { sortedOwnKeys } from "../utils/object.js";
import { makeExplainNode, traceLeaf, traceLeafTreeNode, writeTreeLine } from "./explain.js";
import { MatcherNode } from "./node.js";

type SeenPairs = WeakMap<object, WeakSet<object>>;

/**
 * Deep structural equality applying `cfg` converters once per convertible object.
 * Leaves scalar/no-converter paths strictly inside `valuesEqual`.
 */
export function valuesEqualConv(a: unknown, b: unknown, cfg: CompileConfig, seen?: SeenPairs): boolean {
  if (a === MISSING || b === MISSING || a === undefined || b === undefined) {
    return false;
  }
  const ca = a !== null && typeof a === "object" ? cfg.applyConverter(a) : a;
  if (ca !== a) {
    return valuesEqual(ca, b, seen);
  }
  if (a === null || b === null) {
    return a === null && b === null;
  }
  if (typeof a !== "object" || typeof b !== "object") {
    return valuesEqual(a, b, seen);
  }
  if (
    a instanceof Date ||
    b instanceof Date ||
    a instanceof RegExp ||
    b instanceof RegExp ||
    a instanceof Uint8Array ||
    b instanceof Uint8Array
  ) {
    return valuesEqual(a, b, seen);
  }
  const pairMap = seen ?? new WeakMap<object, WeakSet<object>>();
  let set = pairMap.get(a);
  if (set?.has(b)) {
    return true;
  }
  if (!set) {
    set = new WeakSet<object>();
    pairMap.set(a, set);
  }
  set.add(b);
  try {
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
        return false;
      }
      for (let i = 0; i < a.length; i++) {
        if (!valuesEqualConv(a[i], b[i], cfg, pairMap)) {
          return false;
        }
      }
      return true;
    }
    if (!isRecordObject(a) || !isRecordObject(b)) {
      return a === b;
    }
    const keysA = sortedOwnKeys(a).filter((k) => a[k] !== undefined);
    const keysB = sortedOwnKeys(b).filter((k) => b[k] !== undefined);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (let i = 0; i < keysA.length; i++) {
      const k = keysA[i];
      if (keysB[i] !== k || !valuesEqualConv(a[k], b[k], cfg, pairMap)) {
        return false;
      }
    }
    return true;
  } finally {
    set.delete(b);
  }
}

function matchEqWith(
  record: unknown,
  condition: unknown,
  eqFn: (a: unknown, b: unknown) => boolean,
): boolean {
  if (eqFn(record, condition)) {
    return true;
  }
  if (Array.isArray(record)) {
    for (let i = 0; i < record.length; i++) {
      if (eqFn(record[i], condition)) {
        return true;
      }
    }
  }
  return false;
}

export abstract class BaseEqNode implements MatcherNode {
  constructor(
    protected readonly condition: unknown,
    protected readonly negate: boolean,
  ) {}

  abstract match(record: unknown): boolean;

  priority(): number {
    return this.negate ? 2 : 1;
  }

  protected label(): string {
    return `${this.negate ? "Ne" : "Eq"}(${formatValue(this.condition)})`;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, this.label());
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.label());
  }

  explainTree(order?: number): ExplainNode {
    const op = this.negate ? "$ne" : "$eq";
    return makeExplainNode("operator", this.label(), this.priority(), [], {
      order,
      operator: op,
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    const op = this.negate ? "$ne" : "$eq";
    return traceLeafTreeNode(this, record, "operator", this.label(), {
      order,
      operator: op,
    });
  }
}

export class EqNode extends BaseEqNode {
  match(record: unknown): boolean {
    return matchEqWith(record, this.condition, valuesEqual) !== this.negate;
  }
}

export class EqConvNode extends BaseEqNode {
  constructor(
    condition: unknown,
    private readonly cfg: CompileConfig,
    negate = false,
  ) {
    super(condition, negate);
  }

  match(record: unknown): boolean {
    return (
      matchEqWith(record, this.condition, (a, b) => valuesEqualConv(a, b, this.cfg)) !== this.negate
    );
  }
}

/** Null condition (literal null, `$eq: null`): explicit null, missing, or array containing null. */
export class NullNode implements MatcherNode {
  match(record: unknown): boolean {
    if (record === null || record === undefined || record === MISSING) {
      return true;
    }
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (record[i] === null || record[i] === undefined) {
          return true;
        }
      }
    }
    return false;
  }

  priority(): number {
    return 2;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, "Eq(nil) | NotExists");
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, "Eq(nil) | NotExists");
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("operator", "Eq(nil) | NotExists", this.priority(), [], {
      order,
      operator: "$eq",
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", "Eq(nil) | NotExists", {
      order,
      operator: "$eq",
    });
  }
}

/** Null condition with converter support for scalars and array elements. */
export class NullConvNode extends NullNode {
  constructor(private readonly cfg: CompileConfig) {
    super();
  }

  private isNullConverted(value: unknown): boolean {
    if (value === null || value === undefined || value === MISSING) {
      return true;
    }
    const converted = this.cfg.applyConverter(value);
    return converted === null || converted === undefined;
  }

  override match(record: unknown): boolean {
    if (this.isNullConverted(record)) {
      return true;
    }
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (this.isNullConverted(record[i])) {
          return true;
        }
      }
    }
    return false;
  }
}

export const OrderKind = {
  Gt: 0,
  Gte: 1,
  Lt: 2,
  Lte: 3,
} as const;

export type OrderKind = (typeof OrderKind)[keyof typeof OrderKind];

export const ORDER_NAMES: ReadonlyArray<string> = ["Gt", "Gte", "Lt", "Lte"];

export abstract class BaseOrderNode implements MatcherNode {
  constructor(
    protected readonly kind: OrderKind,
    protected readonly condition: unknown,
  ) {}

  abstract match(record: unknown): boolean;

  priority(): number {
    return 2;
  }

  protected label(): string {
    return `${ORDER_NAMES[this.kind]}(${formatValue(this.condition)})`;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, this.label());
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.label());
  }

  private opName(): string {
    return `$${ORDER_NAMES[this.kind].toLowerCase()}`;
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("operator", this.label(), this.priority(), [], {
      order,
      operator: this.opName(),
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", this.label(), {
      order,
      operator: this.opName(),
    });
  }
}

export class OrderNode extends BaseOrderNode {
  match(record: unknown): boolean {
    const cmp = compareValues(record, this.condition);
    if (cmp === undefined) {
      return false;
    }
    switch (this.kind) {
      case OrderKind.Gt:
        return cmp > 0;
      case OrderKind.Gte:
        return cmp >= 0;
      case OrderKind.Lt:
        return cmp < 0;
      case OrderKind.Lte:
        return cmp <= 0;
    }
  }
}
