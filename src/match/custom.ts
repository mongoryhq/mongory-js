/**
 * Layer: match (runtime custom operator matcher)
 *
 * Wraps user-defined `withOperator(...)` predicates in a `MatcherNode`.
 */

import { ExplainNode, MISSING, Predicate, TraceNode } from "../types.js";
import { formatValue } from "../utils/format.js";
import { makeExplainNode, traceLeaf, traceLeafTreeNode, writeTreeLine } from "./explain.js";
import { MatcherNode } from "./node.js";

export class CustomOpNode implements MatcherNode {
  private readonly priorityWeight: number;

  constructor(
    private readonly name: string,
    private readonly arg: unknown,
    private readonly pred: Predicate,
    priorityHint?: number,
  ) {
    this.priorityWeight = priorityHint !== undefined && priorityHint > 0 ? priorityHint : 3;
  }

  match(record: unknown): boolean {
    if (record === MISSING) {
      return this.pred(undefined, false);
    }
    return this.pred(record, true);
  }

  priority(): number {
    return this.priorityWeight;
  }

  private label(): string {
    return `${this.name}(${formatValue(this.arg)})`;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, this.label());
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.label());
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("custom", this.label(), this.priority(), [], {
      order,
      operator: this.name,
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "custom", this.label(), {
      order,
      operator: this.name,
    });
  }
}
