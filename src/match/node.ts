/**
 * Layer: match (runtime core contracts)
 *
 * Defines the `MatcherNode` runtime interface, priority sorting, and the
 * `ConvValueNode` decorator that applies registered value converters at match time.
 * Zero imports from `src/compile/`.
 */

import { CompileConfig } from "../config.js";
import { ExplainNode, MISSING, TraceNode } from "../types.js";
import { formatTraceValue } from "../utils/format.js";
import { makeTraceNode, statusLabel, writeTreeLine } from "./explain.js";

export interface PriorityParent {
  onChildPriorityChanged(): void;
}

export interface MatcherNode {
  match(record: unknown): boolean;
  priority(): number;
  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void;
  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean;
  explainTree(order?: number): ExplainNode;
  traceTree(record: unknown, order?: number): TraceNode;
  setParent?(parent: PriorityParent): void;
}

export interface NodeTreeMeta {
  order?: number;
  operator?: string;
  field?: string;
  detail?: string;
}

export function sortByPriority(children: MatcherNode[]): void {
  children.sort((a, b) => a.priority() - b.priority());
}

/**
 * Runtime decorator wrapping a leaf matcher when `withConverter` options are active.
 * Keeps the default (no-converter) hot path completely free of converter checks.
 */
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
