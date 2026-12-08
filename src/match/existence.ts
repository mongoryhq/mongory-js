/**
 * Layer: match (runtime existence / presence matchers)
 *
 * Implements `$exists` and `$present` via `BoolOperatorNode`.
 */

import { ExplainNode, TraceNode } from "../types.js";
import { makeExplainNode, traceLeaf, traceLeafTreeNode, writeTreeLine } from "./explain.js";
import { MatcherNode } from "./node.js";

export class BoolOperatorNode implements MatcherNode {
  constructor(
    private readonly op: string,
    private readonly operatorName: "$exists" | "$present",
    private readonly want: boolean,
    private readonly predicate: (record: unknown, want: boolean) => boolean,
  ) {}

  match(record: unknown): boolean {
    return this.predicate(record, this.want);
  }

  priority(): number {
    return 2;
  }

  private label(): string {
    return `${this.op}(${this.want})`;
  }

  explain(lines: string[], prefix: string, isLast: boolean, isRoot: boolean): void {
    writeTreeLine(lines, prefix, isLast, isRoot, this.label());
  }

  trace(record: unknown, lines: string[], prefix: string, isLast: boolean, isRoot: boolean): boolean {
    return traceLeaf(this, record, lines, prefix, isLast, isRoot, this.label());
  }

  explainTree(order?: number): ExplainNode {
    return makeExplainNode("operator", this.label(), this.priority(), [], {
      order,
      operator: this.operatorName,
    });
  }

  traceTree(record: unknown, order?: number): TraceNode {
    return traceLeafTreeNode(this, record, "operator", this.label(), {
      order,
      operator: this.operatorName,
    });
  }
}
