import { CompileContext, OperatorBuilder } from "../compile_ctx.js";
import { compareNumbers, compareValues, valuesEqual } from "../utils/compare.js";
import {
  MatcherNode,
  formatTraceValue,
  formatValue,
  makeExplainNode,
  makeTraceNode,
  statusLabel,
  traceLeaf,
  traceLeafTreeNode,
  writeTreeLine,
} from "../explain.js";
import { CompileConfig } from "../options.js";
import { NotNode } from "./composite.js";
import { ExplainNode, MISSING, TraceNode } from "../types.js";
import { isRecordObject } from "../utils/guards.js";
import { sortedOwnKeys } from "../utils/object.js";

export class ConvValueNode implements MatcherNode {
  constructor(
    private readonly cfg: CompileConfig,
    private readonly inner: MatcherNode,
    private readonly fixedLabel?: string,
  ) {}

  match(record: unknown): boolean {
    if (record === MISSING || record === null || record === undefined) {
      return this.inner.match(record);
    }
    const converted = this.cfg.applyConverter(record);
    return this.inner.match(converted);
  }

  priority(): number {
    return this.inner.priority();
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    this.inner.explain(lines, prefix, isLast, isRoot);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    const matched = this.match(record);
    let label = this.fixedLabel;
    if (!label) {
      const tmp: string[] = [];
      this.inner.explain(tmp, "", true, true);
      label = tmp[0] ?? "";
    }
    writeTreeLine(lines, prefix, isLast, isRoot, `[${statusLabel(matched)}] ${label} | value=${formatTraceValue(record)}`);
    return matched;
  }

  explainTree(order?: number): ExplainNode {
    return this.inner.explainTree(order);
  }

  traceTree(record: unknown, order?: number): TraceNode {
    const matched = this.match(record);
    const exp = this.inner.explainTree(order);
    return makeTraceNode(
      exp.kind,
      matched,
      exp.label,
      exp.priority,
      record,
      [],
      { order, operator: exp.operator },
    );
  }
}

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
  if (a instanceof Date || b instanceof Date || a instanceof RegExp || b instanceof RegExp || a instanceof Uint8Array || b instanceof Uint8Array) {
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

abstract class BaseEqNode implements MatcherNode {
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

export class EqScalarNode extends BaseEqNode {
  private readonly isNumber: boolean;

  constructor(condition: string | boolean | number, negate: boolean) {
    super(condition, negate);
    this.isNumber = typeof condition === "number";
  }

  private equalsScalar(v: unknown): boolean {
    if (v === this.condition) {
      return true;
    }
    if (this.isNumber && typeof v === "bigint") {
      return compareNumbers(v, this.condition as number) === 0;
    }
    return false;
  }

  match(record: unknown): boolean {
    if (this.equalsScalar(record)) {
      return !this.negate;
    }
    if (Array.isArray(record)) {
      for (let i = 0, len = record.length; i < len; i++) {
        if (this.equalsScalar(record[i])) {
          return !this.negate;
        }
      }
    }
    return this.negate;
  }
}

/** Null condition (literal null, `$eq: null`): explicit null, missing, or array containing null. */
class NullNode implements MatcherNode {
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
class NullConvNode extends NullNode {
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

const enum OrderKind {
  Gt = 0,
  Gte = 1,
  Lt = 2,
  Lte = 3,
}

const ORDER_NAMES: ReadonlyArray<string> = ["Gt", "Gte", "Lt", "Lte"];

abstract class BaseOrderNode implements MatcherNode {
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

class OrderNumberNode extends BaseOrderNode {
  constructor(
    kind: OrderKind,
    private readonly target: number,
  ) {
    super(kind, target);
  }

  match(record: unknown): boolean {
    if (typeof record === "number") {
      switch (this.kind) {
        case OrderKind.Gt:
          return record > this.target;
        case OrderKind.Gte:
          return record >= this.target;
        case OrderKind.Lt:
          return record < this.target;
        case OrderKind.Lte:
          return record <= this.target;
      }
    }
    if (typeof record === "bigint") {
      const cmp = compareNumbers(record, this.target);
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
    return false;
  }
}

class OrderStringNode extends BaseOrderNode {
  constructor(
    kind: OrderKind,
    private readonly target: string,
  ) {
    super(kind, target);
  }

  match(record: unknown): boolean {
    if (typeof record !== "string") {
      return false;
    }
    switch (this.kind) {
      case OrderKind.Gt:
        return record > this.target;
      case OrderKind.Gte:
        return record >= this.target;
      case OrderKind.Lt:
        return record < this.target;
      case OrderKind.Lte:
        return record <= this.target;
    }
  }
}

class OrderDateNode extends BaseOrderNode {
  private readonly targetTs: number;

  constructor(kind: OrderKind, target: Date) {
    super(kind, target);
    this.targetTs = target.getTime();
  }

  match(record: unknown): boolean {
    if (!(record instanceof Date)) {
      return false;
    }
    const ts = record.getTime();
    if (Number.isNaN(ts)) {
      return false;
    }
    switch (this.kind) {
      case OrderKind.Gt:
        return ts > this.targetTs;
      case OrderKind.Gte:
        return ts >= this.targetTs;
      case OrderKind.Lt:
        return ts < this.targetTs;
      case OrderKind.Lte:
        return ts <= this.targetTs;
    }
  }
}

class OrderNode extends BaseOrderNode {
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
