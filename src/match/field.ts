/**
 * Layer: match (runtime field extraction & literal array-record dispatch)
 *
 * Implements `FieldNode`, `ExtFieldNode` (custom field hooks), `LiteralNode`,
 * and `ExtLiteralNode` (converter-aware lazy array-record matching).
 *
 * Note: `LiteralNode` receives an injected `buildArrayMatcher` thunk from the
 * compile layer so `src/match/` has zero imports from `src/compile/`.
 */

import { CompileConfig } from "../config.js";
import { ExplainNode, MISSING, TraceNode } from "../types.js";
import { formatTraceValue } from "../utils/format.js";
import { isFieldContainer } from "../utils/guards.js";
import {
  explainBranch,
  makeExplainNode,
  makeTraceNode,
  markTreeSkipped,
  traceWrapped,
  traceWrappedTree,
  writeTreeLine,
} from "./explain.js";
import { MatcherNode, PriorityParent } from "./node.js";

const INVALID_CONTAINER = Symbol("mongory.invalidContainer");

export class FieldNode implements MatcherNode, PriorityParent {
  private parent?: PriorityParent;

  constructor(
    protected readonly field: string,
    protected readonly index: number | undefined,
    protected readonly literal: MatcherNode,
    protected readonly isNested: boolean,
  ) {
    literal.setParent?.(this);
  }

  setParent(parent: PriorityParent): void {
    this.parent = parent;
  }

  onChildPriorityChanged(): void {
    this.parent?.onChildPriorityChanged();
  }

  protected extract(record: unknown): unknown | typeof INVALID_CONTAINER {
    if (!isFieldContainer(record)) {
      return INVALID_CONTAINER;
    }
    if (Array.isArray(record)) {
      if (this.index !== undefined) {
        let idx = this.index;
        if (idx < 0) {
          idx += record.length;
        }
        if (idx >= 0 && idx < record.length) {
          return record[idx];
        }
      }
      return MISSING;
    }
    if (Object.hasOwn(record, this.field)) {
      const val = (record as Record<string, unknown>)[this.field];
      return val === undefined ? MISSING : val;
    }
    return MISSING;
  }

  match(record: unknown): boolean {
    const val = this.extract(record);
    if (val === INVALID_CONTAINER) {
      if (this.isNested) {
        return this.literal.match(MISSING);
      }
      return false;
    }
    return this.literal.match(val);
  }

  priority(): number {
    return 1 + this.literal.priority();
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    explainBranch(lines, prefix, isLast, isRoot, `Field(${JSON.stringify(this.field)})`, [this.literal]);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    const val = this.extract(record);
    if (val === INVALID_CONTAINER) {
      if (this.isNested) {
        return traceWrapped(MISSING, lines, prefix, isLast, isRoot, `Field(${JSON.stringify(this.field)})`, this.literal, false);
      }
      writeTreeLine(
        lines,
        prefix,
        isLast,
        isRoot,
        `[FAIL] Field(${JSON.stringify(this.field)}) | value=${formatTraceValue(record)}`,
      );
      return false;
    }
    return traceWrapped(val, lines, prefix, isLast, isRoot, `Field(${JSON.stringify(this.field)})`, this.literal, false);
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode(
      "field",
      `Field(${JSON.stringify(this.field)})`,
      this.priority(),
      [this.literal.explainTree()],
      { order, field: this.field },
    );
  }

  traceTree(record: unknown, order?: number): TraceNode {
    const label = `Field(${JSON.stringify(this.field)})`;
    const val = this.extract(record);
    if (val === INVALID_CONTAINER) {
      if (this.isNested) {
        return traceWrappedTree(this, MISSING, "field", label, this.literal, false, {
          order,
          field: this.field,
        });
      }
      return makeTraceNode(
        "field",
        false,
        label,
        this.priority(),
        record,
        [markTreeSkipped(this.literal.explainTree(), "non-container")],
        { order, field: this.field, detail: "non-container" },
      );
    }
    return traceWrappedTree(this, val, "field", label, this.literal, false, {
      order,
      field: this.field,
    });
  }
}

export class ExtFieldNode extends FieldNode {
  constructor(
    field: string,
    index: number | undefined,
    literal: MatcherNode,
    isNested: boolean,
    private readonly cfg: CompileConfig,
  ) {
    super(field, index, literal, isNested);
  }

  protected override extract(record: unknown): unknown | typeof INVALID_CONTAINER {
    if (
      record !== null &&
      record !== undefined &&
      record !== MISSING &&
      typeof record === "object" &&
      !Array.isArray(record)
    ) {
      const custom = this.cfg.resolveCustomField(record, this.field);
      if (custom.handled) {
        return custom.value;
      }
    }
    return super.extract(record);
  }
}

export class LiteralNode implements MatcherNode, PriorityParent {
  protected arrayRecord: MatcherNode | undefined;
  private parent?: PriorityParent;

  constructor(
    protected readonly dispatched: MatcherNode,
    private readonly buildArrayMatcher: () => MatcherNode,
  ) {
    dispatched.setParent?.(this);
  }

  setParent(parent: PriorityParent): void {
    this.parent = parent;
  }

  onChildPriorityChanged(): void {
    this.parent?.onChildPriorityChanged();
  }

  protected ensureArrayRecord(): MatcherNode {
    if (!this.arrayRecord) {
      const prevPriority = this.priority();
      const built = this.buildArrayMatcher();
      built.setParent?.(this);
      this.arrayRecord = built;
      if (this.priority() !== prevPriority) {
        this.parent?.onChildPriorityChanged();
      }
    }
    return this.arrayRecord;
  }

  match(record: unknown): boolean {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().match(record);
    }
    return this.dispatched.match(record);
  }

  priority(): number {
    return (this.arrayRecord ?? this.dispatched).priority();
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    (this.arrayRecord ?? this.dispatched).explain(lines, prefix, isLast, isRoot);
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().trace(record, lines, prefix, isLast, isRoot);
    }
    return this.dispatched.trace(record, lines, prefix, isLast, isRoot);
  }

  explainTree(order?: number): ExplainNode {
    return (this.arrayRecord ?? this.dispatched).explainTree(order);
  }

  traceTree(record: unknown, order?: number): TraceNode {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().traceTree(record, order);
    }
    return this.dispatched.traceTree(record, order);
  }
}

export class ExtLiteralNode extends LiteralNode {
  constructor(
    dispatched: MatcherNode,
    buildArrayMatcher: () => MatcherNode,
    private readonly cfg: CompileConfig,
    private readonly convertArrayContainer: boolean,
  ) {
    super(dispatched, buildArrayMatcher);
  }

  override match(record: unknown): boolean {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().match(record);
    }
    if (this.convertArrayContainer && record !== null && typeof record === "object") {
      const converted = this.cfg.applyConverter(record);
      if (Array.isArray(converted)) {
        return this.ensureArrayRecord().match(converted);
      }
    }
    return this.dispatched.match(record);
  }

  override trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().trace(record, lines, prefix, isLast, isRoot);
    }
    if (this.convertArrayContainer && record !== null && typeof record === "object") {
      const converted = this.cfg.applyConverter(record);
      if (Array.isArray(converted)) {
        return this.ensureArrayRecord().trace(converted, lines, prefix, isLast, isRoot);
      }
    }
    return this.dispatched.trace(record, lines, prefix, isLast, isRoot);
  }

  override traceTree(record: unknown, order?: number): TraceNode {
    if (Array.isArray(record)) {
      return this.ensureArrayRecord().traceTree(record, order);
    }
    if (this.convertArrayContainer && record !== null && typeof record === "object") {
      const converted = this.cfg.applyConverter(record);
      if (Array.isArray(converted)) {
        return this.ensureArrayRecord().traceTree(converted, order);
      }
    }
    return this.dispatched.traceTree(record, order);
  }
}
